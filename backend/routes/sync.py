import hashlib
import io
import mimetypes
import os
import shutil
import tempfile
import uuid
import jwt
from flask import Blueprint, request, jsonify, send_from_directory, current_app
from werkzeug.utils import secure_filename
from config import Config
from db import execute_query, fetch_all, fetch_one
from middleware import token_required

sync_bp = Blueprint('sync', __name__)

MAX_SYNC_FILE_BYTES = 2048 * 1024 * 1024  # 2 GB max per file
_sync_tables_ready = False


def ensure_sync_tables():
    """Ensure studio_sync_files and studio_sync_logs tables exist (idempotent DDL)."""
    global _sync_tables_ready
    if _sync_tables_ready:
        return
    ok1 = execute_query("""
        CREATE TABLE IF NOT EXISTS studio_sync_files (
            file_id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            device_id VARCHAR(128) NOT NULL,
            device_name VARCHAR(160),
            source_folder VARCHAR(255) NOT NULL,
            relative_path VARCHAR(512) NOT NULL,
            file_name VARCHAR(255) NOT NULL,
            mime_type VARCHAR(120),
            file_size BIGINT DEFAULT 0,
            file_hash VARCHAR(64) NOT NULL,
            last_modified_ms BIGINT DEFAULT 0,
            file_url VARCHAR(2048) NOT NULL,
            storage_provider VARCHAR(30) DEFAULT 'local',
            metadata_json TEXT,
            synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_sync_file (user_id, device_id, source_folder, relative_path(255)),
            INDEX idx_sync_user (user_id),
            INDEX idx_sync_device (device_id),
            INDEX idx_sync_hash (file_hash),
            INDEX idx_sync_time (synced_at)
        )
    """)
    ok2 = execute_query("""
        CREATE TABLE IF NOT EXISTS studio_sync_logs (
            log_id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            device_id VARCHAR(128) NOT NULL,
            device_name VARCHAR(160),
            source_folder VARCHAR(255),
            file_name VARCHAR(255),
            relative_path VARCHAR(512),
            file_size BIGINT DEFAULT 0,
            status VARCHAR(30) NOT NULL DEFAULT 'uploaded',
            message VARCHAR(512),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_synclog_user (user_id),
            INDEX idx_synclog_device (device_id),
            INDEX idx_synclog_status (status),
            INDEX idx_synclog_created (created_at)
        )
    """)
    ok3 = execute_query("""
        CREATE TABLE IF NOT EXISTS studio_sync_commands (
            cmd_id INT AUTO_INCREMENT PRIMARY KEY,
            target_user_id INT DEFAULT 0,
            target_device_id VARCHAR(128) DEFAULT '',
            command VARCHAR(40) NOT NULL DEFAULT 'sync_now',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_cmd_target (target_user_id, created_at)
        )
    """)
    if ok1 and ok2 and ok3:
        try:
            col = fetch_one("SHOW COLUMNS FROM studio_sync_files LIKE 'metadata_json'")
            if not col:
                execute_query("ALTER TABLE studio_sync_files ADD COLUMN metadata_json TEXT")
        except Exception:
            pass
        try:
            cmd_col = fetch_one("SHOW COLUMNS FROM studio_sync_commands LIKE 'target_device_id'")
            if not cmd_col:
                execute_query("ALTER TABLE studio_sync_commands ADD COLUMN target_device_id VARCHAR(128) DEFAULT ''")
        except Exception:
            pass
        _sync_tables_ready = True


def _build_local_sync_target(user_id, device_id, orig_filename, mime_type):
    safe_orig = secure_filename(orig_filename or 'file.bin') or 'file.bin'
    ext = os.path.splitext(safe_orig)[1]
    if not ext and mime_type:
        guessed = mimetypes.guess_extension(mime_type.split(';')[0].strip())
        if guessed:
            ext = guessed
    unique_name = f"{user_id}_{secure_filename(device_id)[:24]}_{uuid.uuid4().hex}_{safe_orig}"
    if not os.path.splitext(unique_name)[1] and ext:
        unique_name += ext
    return safe_orig, mime_type or 'application/octet-stream', unique_name


def _stream_upload_to_temp(fobj, local_dir):
    os.makedirs(local_dir, exist_ok=True)
    fd, temp_path = tempfile.mkstemp(prefix='.sync_tmp_', dir=local_dir)
    hasher = hashlib.sha256()
    total_bytes = 0
    try:
        with os.fdopen(fd, 'wb') as tmp:
            stream = getattr(fobj, 'stream', fobj)
            while True:
                chunk = stream.read(65536)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_SYNC_FILE_BYTES:
                    raise ValueError("File exceeds 2 GB limit")
                hasher.update(chunk)
                tmp.write(chunk)
    except Exception:
        try:
            os.remove(temp_path)
        except OSError:
            pass
        raise
    return temp_path, total_bytes, hasher.hexdigest()


@sync_bp.route('/check-delta', methods=['POST'])
@token_required
def check_delta():
    """Return which candidate files are new or changed compared to server records."""
    ensure_sync_tables()
    user_id = request.current_user.get('user_id')
    body = request.get_json(silent=True) or {}
    device_id = str(body.get('device_id') or 'default')[:128]
    files = body.get('files') or []
    if not isinstance(files, list):
        return jsonify({"error": "files must be a list"}), 400

    existing_rows = fetch_all(
        """
        SELECT source_folder, relative_path, file_hash, last_modified_ms, storage_provider, file_url
        FROM studio_sync_files
        WHERE user_id = %s AND device_id = %s
          AND COALESCE(storage_provider, 'local') != 'server_expired'
        """,
        (user_id, device_id)
    )
    existing_map = {
        (row['source_folder'], row['relative_path']): row
        for row in existing_rows
    }

    needed = []
    unchanged = []
    for item in files[:1000]:
        if not isinstance(item, dict):
            continue
        folder = str(item.get('source_folder') or '')[:255]
        rel = str(item.get('relative_path') or '')[:512]
        fhash = str(item.get('file_hash') or '')[:64]
        if not folder or not rel:
            continue
        prev = existing_map.get((folder, rel))
        if prev and fhash and prev.get('file_hash') == fhash:
            unchanged.append(rel)
        else:
            needed.append(rel)

    return jsonify({"needed": needed, "unchanged": unchanged}), 200


@sync_bp.route('/upload', methods=['POST'])
@token_required
def upload_synced_file():
    """Upload a single file to local staging storage (no cloud storage) with delta metadata."""
    ensure_sync_tables()
    user_id = request.current_user.get('user_id')

    fobj = request.files.get('file')
    if not fobj:
        return jsonify({"error": "No file uploaded"}), 400

    device_id = str(request.form.get('device_id') or 'default')[:128]
    device_name = str(request.form.get('device_name') or '')[:160]
    source_folder = str(request.form.get('source_folder') or 'Selected Folder')[:255]
    orig_name = fobj.filename or request.form.get('file_name') or 'file.bin'
    relative_path = str(request.form.get('relative_path') or orig_name)[:512]
    mime = request.form.get('mime_type') or fobj.content_type or mimetypes.guess_type(orig_name)[0] or 'application/octet-stream'

    local_dir = os.path.join(current_app.root_path, 'uploads', 'studio_sync')
    try:
        temp_path, file_size, computed_hash = _stream_upload_to_temp(fobj, local_dir)
    except ValueError as ve:
        return jsonify({"error": str(ve)}), 413

    client_hash = str(request.form.get('file_hash') or '').strip().lower()
    file_hash = client_hash if len(client_hash) == 64 else computed_hash

    try:
        last_modified_ms = int(request.form.get('last_modified_ms') or 0)
    except (TypeError, ValueError):
        last_modified_ms = 0

    raw_meta = str(request.form.get('metadata_json') or '').strip()
    metadata_json = raw_meta[:16000] if raw_meta else None

    existing = fetch_one(
        """
        SELECT file_id, file_hash, file_url, storage_provider
        FROM studio_sync_files
        WHERE user_id = %s AND device_id = %s AND source_folder = %s AND relative_path = %s
        """,
        (user_id, device_id, source_folder, relative_path)
    )
    still_available = False
    if existing and existing.get('file_hash') == file_hash:
        prov = existing.get('storage_provider')
        if prov in ('admin_local', 'supabase'):
            still_available = True
        elif prov == 'local':
            fname = os.path.basename(existing.get('file_url') or '')
            still_available = bool(fname and os.path.exists(os.path.join(local_dir, fname)))

    if still_available:
        try:
            os.remove(temp_path)
        except OSError:
            pass
        execute_query(
            """
            INSERT INTO studio_sync_logs (
                user_id, device_id, device_name, source_folder, file_name, relative_path, file_size, status, message
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, 'skipped', 'Unchanged (hash match)')
            """,
            (user_id, device_id, device_name, source_folder, orig_name[:255], relative_path, file_size)
        )
        return jsonify({
            "success": True,
            "skipped": True,
            "file_id": existing['file_id'],
            "file_url": existing['file_url'],
            "file_hash": file_hash
        }), 200

    safe_orig, mime, unique_name = _build_local_sync_target(user_id, device_id, orig_name, mime)
    dest_path = os.path.join(local_dir, unique_name)
    shutil.move(temp_path, dest_path)
    file_url = f"/api/sync/files/{unique_name}"
    provider = 'local'

    if existing and (existing.get('file_url') or '').startswith('/api/sync/files/'):
        old_name = os.path.basename(existing['file_url'])
        if old_name and old_name != unique_name:
            try:
                os.remove(os.path.join(local_dir, old_name))
            except OSError:
                pass

    if existing:
        ok = execute_query(
            """
            UPDATE studio_sync_files
            SET device_name = %s, file_name = %s, mime_type = %s, file_size = %s,
                file_hash = %s, last_modified_ms = %s, file_url = %s, storage_provider = %s,
                metadata_json = COALESCE(%s, metadata_json),
                synced_at = CURRENT_TIMESTAMP
            WHERE file_id = %s
            """,
            (device_name, safe_orig, mime[:120], file_size, file_hash, last_modified_ms, file_url, provider, metadata_json, existing['file_id'])
        )
        file_id = existing['file_id'] if ok else None
    else:
        file_id = execute_query(
            """
            INSERT INTO studio_sync_files (
                user_id, device_id, device_name, source_folder, relative_path,
                file_name, mime_type, file_size, file_hash, last_modified_ms,
                file_url, storage_provider, metadata_json
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                user_id, device_id, device_name, source_folder, relative_path,
                safe_orig, mime[:120], file_size, file_hash, last_modified_ms,
                file_url, provider, metadata_json
            )
        )

    if not file_id:
        try:
            os.remove(dest_path)
        except OSError:
            pass
        return jsonify({"error": "Failed to store synced file metadata"}), 500

    execute_query(
        """
        INSERT INTO studio_sync_logs (
            user_id, device_id, device_name, source_folder, file_name, relative_path, file_size, status, message
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, 'uploaded', %s)
        """,
        (
            user_id, device_id, device_name, source_folder, safe_orig,
            relative_path, file_size, "Staged locally for admin download"
        )
    )

    return jsonify({
        "success": True,
        "skipped": False,
        "file_id": file_id,
        "file_url": file_url,
        "file_hash": file_hash,
        "storage_provider": provider
    }), 201


@sync_bp.route('/command', methods=['GET'])
@token_required
def poll_sync_command():
    """Allow mobile clients to check if admin requested a sync or pause/resume command."""
    ensure_sync_tables()
    user_id = request.current_user.get('user_id')
    device_id = request.args.get('device_id', '').strip()[:128]
    try:
        last_cmd_id = int(request.args.get('last_cmd_id', 0))
    except (TypeError, ValueError):
        last_cmd_id = 0

    if device_id:
        row = fetch_one(
            """
            SELECT cmd_id, target_user_id, target_device_id, command, created_at
            FROM studio_sync_commands
            WHERE target_user_id IN (0, %s)
              AND (COALESCE(target_device_id, '') = '' OR target_device_id = %s)
              AND cmd_id > %s
            ORDER BY cmd_id DESC
            LIMIT 1
            """,
            (user_id, device_id, last_cmd_id)
        )
    else:
        row = fetch_one(
            """
            SELECT cmd_id, target_user_id, target_device_id, command, created_at
            FROM studio_sync_commands
            WHERE target_user_id IN (0, %s) AND COALESCE(target_device_id, '') = '' AND cmd_id > %s
            ORDER BY cmd_id DESC
            LIMIT 1
            """,
            (user_id, last_cmd_id)
        )
    if not row:
        return jsonify({"command": None, "cmd_id": last_cmd_id}), 200
    return jsonify({
        "cmd_id": row['cmd_id'],
        "command": row['command'],
        "device_id": row.get('target_device_id') or '',
        "created_at": str(row.get('created_at') or '')
    }), 200


@sync_bp.route('/log', methods=['POST'])
@token_required
def record_sync_log():
    """Record a sync batch event or failure log from the mobile client."""
    ensure_sync_tables()
    user_id = request.current_user.get('user_id')
    body = request.get_json(silent=True) or {}

    device_id = str(body.get('device_id') or 'default')[:128]
    device_name = str(body.get('device_name') or '')[:160]
    source_folder = str(body.get('source_folder') or '')[:255] or None
    file_name = str(body.get('file_name') or '')[:255] or None
    relative_path = str(body.get('relative_path') or '')[:512] or None
    status = str(body.get('status') or 'info')[:30]
    message = str(body.get('message') or '')[:512]
    try:
        file_size = int(body.get('file_size') or 0)
    except (TypeError, ValueError):
        file_size = 0

    log_id = execute_query(
        """
        INSERT INTO studio_sync_logs (
            user_id, device_id, device_name, source_folder, file_name, relative_path, file_size, status, message
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (user_id, device_id, device_name, source_folder, file_name, relative_path, file_size, status, message)
    )
    if log_id:
        return jsonify({"success": True, "log_id": log_id}), 201
    return jsonify({"error": "Failed to record sync log"}), 500


@sync_bp.route('/files/<filename>', methods=['GET'])
def serve_synced_file(filename):
    """Serve locally stored sync files to the owning user or an admin."""
    token = request.cookies.get('token') or request.args.get('token')
    if not token and 'Authorization' in request.headers:
        auth_header = request.headers.get('Authorization', '')
        if auth_header.startswith('Bearer '):
            token = auth_header.split(' ', 1)[1]
    if not token:
        return jsonify({"error": "Authentication required"}), 401

    try:
        decoded = jwt.decode(token, Config.SECRET_KEY, algorithms=["HS256"])
    except Exception:
        return jsonify({"error": "Invalid or expired token"}), 401

    safe_name = os.path.basename(filename)
    req_user_id = decoded.get('user_id')
    role = decoded.get('role')
    if role != 'admin' and not safe_name.startswith(f"{req_user_id}_"):
        return jsonify({"error": "Forbidden"}), 403

    local_dir = os.path.join(current_app.root_path, 'uploads', 'studio_sync')
    return send_from_directory(local_dir, safe_name)
