import base64
import io
import json
import mimetypes
import os
import uuid
import jwt
from flask import Blueprint, request, jsonify, send_from_directory, current_app
from werkzeug.utils import secure_filename
from config import Config
from db import execute_query
from storage import upload_file_to_supabase

data_intake_bp = Blueprint('data_intake', __name__)

MAX_FILE_BYTES = 25 * 1024 * 1024  # 25 MB safety limit per submission
_data_table_ready = False


def ensure_user_data_table():
    """Ensure user_data_records table exists (idempotent DDL for cloud deployments)."""
    global _data_table_ready
    if _data_table_ready:
        return
    ok = execute_query("""
        CREATE TABLE IF NOT EXISTS user_data_records (
            record_id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            data_type VARCHAR(30) NOT NULL DEFAULT 'json',
            category VARCHAR(80) DEFAULT 'general',
            title VARCHAR(255),
            text_content MEDIUMTEXT,
            json_payload MEDIUMTEXT,
            file_name VARCHAR(255),
            mime_type VARCHAR(120),
            file_size BIGINT DEFAULT 0,
            file_url VARCHAR(2048),
            storage_provider VARCHAR(30) DEFAULT 'none',
            ip_address VARCHAR(64),
            user_agent VARCHAR(512),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_udata_user (user_id),
            INDEX idx_udata_type (data_type),
            INDEX idx_udata_category (category),
            INDEX idx_udata_created (created_at)
        )
    """)
    if ok:
        _data_table_ready = True


def _extract_user_id(fallback_user_id=None):
    token = request.cookies.get('token')
    if not token and 'Authorization' in request.headers:
        auth_header = request.headers.get('Authorization', '')
        if auth_header.startswith('Bearer '):
            token = auth_header.split(' ', 1)[1]
    if token:
        try:
            decoded = jwt.decode(token, Config.SECRET_KEY, algorithms=["HS256"])
            if decoded.get('user_id'):
                return decoded.get('user_id')
        except Exception:
            pass
    try:
        return int(fallback_user_id) if fallback_user_id is not None and str(fallback_user_id).strip() != '' else None
    except (TypeError, ValueError):
        return None


def _classify_mime(mime_type, filename=''):
    m = (mime_type or '').lower()
    if m.startswith('image/'):
        return 'image'
    if m.startswith('audio/'):
        return 'audio'
    if m.startswith('video/'):
        return 'video'
    if m == 'application/json' or filename.lower().endswith('.json'):
        return 'json'
    if m.startswith('text/') or filename.lower().endswith(('.txt', '.md', '.csv', '.log')):
        return 'text'
    if m in ('application/pdf', 'application/msword') or 'officedocument' in m or filename.lower().endswith(('.pdf', '.doc', '.docx', '.xls', '.xlsx')):
        return 'document'
    return 'binary'


def _save_bytes(raw_bytes, orig_filename, mime_type):
    safe_orig = secure_filename(orig_filename or 'upload.bin') or 'upload.bin'
    ext = os.path.splitext(safe_orig)[1]
    if not ext and mime_type:
        guessed = mimetypes.guess_extension(mime_type.split(';')[0].strip())
        if guessed:
            ext = guessed
    unique_name = f"{uuid.uuid4().hex}_{safe_orig}"
    if not os.path.splitext(unique_name)[1] and ext:
        unique_name += ext

    buf = io.BytesIO(raw_bytes)
    buf.filename = safe_orig
    buf.content_type = mime_type or 'application/octet-stream'

    cloud_url = upload_file_to_supabase(buf, f"user_data/{unique_name}")
    if cloud_url:
        return safe_orig, mime_type or 'application/octet-stream', len(raw_bytes), cloud_url, 'supabase'

    local_dir = os.path.join(current_app.root_path, 'uploads', 'user_data')
    os.makedirs(local_dir, exist_ok=True)
    local_path = os.path.join(local_dir, unique_name)
    with open(local_path, 'wb') as f:
        f.write(raw_bytes)
    return safe_orig, mime_type or 'application/octet-stream', len(raw_bytes), f"/api/data/files/{unique_name}", 'local'


@data_intake_bp.route('', methods=['POST'])
@data_intake_bp.route('/', methods=['POST'])
def receive_user_data():
    """
    Universal intake endpoint for user-submitted data of any type:
    - multipart/form-data (files of any type + optional text/json fields)
    - application/json (arbitrary JSON, text, or base64 file payloads)
    - text/plain or raw binary bodies (application/octet-stream, image/*, audio/*, etc.)
    """
    ensure_user_data_table()

    forwarded_for = request.headers.get('X-Forwarded-For', '')
    ip_address = (forwarded_for.split(',')[0].strip() if forwarded_for else (request.remote_addr or ''))[:64]
    user_agent = str(request.headers.get('User-Agent') or '')[:512]

    content_type = (request.content_type or '').lower()
    created_ids = []

    if 'multipart/form-data' in content_type:
        user_id = _extract_user_id(request.form.get('user_id'))
        category = str(request.form.get('category') or 'general')[:80]
        title = str(request.form.get('title') or '')[:255] or None
        text_content = request.form.get('text_content') or request.form.get('text')
        json_raw = request.form.get('json_payload') or request.form.get('metadata')
        explicit_type = request.form.get('data_type')

        files = request.files.getlist('files') or ([] if 'file' not in request.files else [request.files['file']])
        if not files and request.files:
            # Support any arbitrary file field name
            files = list(request.files.values())

        if files:
            for fobj in files:
                raw_bytes = fobj.read()
                if len(raw_bytes) > MAX_FILE_BYTES:
                    return jsonify({"error": f"File '{fobj.filename}' exceeds 25 MB limit"}), 413
                mime = fobj.content_type or mimetypes.guess_type(fobj.filename or '')[0] or 'application/octet-stream'
                fname, mime, fsize, furl, provider = _save_bytes(raw_bytes, fobj.filename, mime)
                dtype = str(explicit_type or _classify_mime(mime, fname))[:30]
                rid = execute_query(
                    """
                    INSERT INTO user_data_records (
                        user_id, data_type, category, title, text_content, json_payload,
                        file_name, mime_type, file_size, file_url, storage_provider,
                        ip_address, user_agent
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        user_id, dtype, category, title or fname, text_content, json_raw,
                        fname, mime, fsize, furl, provider, ip_address, user_agent
                    )
                )
                if rid:
                    created_ids.append(rid)
        else:
            dtype = str(explicit_type or ('json' if json_raw else 'text'))[:30]
            rid = execute_query(
                """
                INSERT INTO user_data_records (
                    user_id, data_type, category, title, text_content, json_payload,
                    storage_provider, ip_address, user_agent
                ) VALUES (%s, %s, %s, %s, %s, %s, 'none', %s, %s)
                """,
                (user_id, dtype, category, title, text_content, json_raw, ip_address, user_agent)
            )
            if rid:
                created_ids.append(rid)

    elif 'application/json' in content_type:
        body = request.get_json(silent=True)
        if body is None:
            return jsonify({"error": "Invalid JSON body"}), 400
        if not isinstance(body, dict):
            body = {"value": body}

        user_id = _extract_user_id(body.get('user_id'))
        category = str(body.get('category') or 'general')[:80]
        title = str(body.get('title') or '')[:255] or None
        text_content = body.get('text_content') if isinstance(body.get('text_content'), str) else None
        explicit_type = body.get('data_type')

        file_b64 = body.get('file_base64')
        if file_b64 and isinstance(file_b64, str):
            if ',' in file_b64 and file_b64.startswith('data:'):
                header, file_b64 = file_b64.split(',', 1)
                default_mime = header.split(';')[0].replace('data:', '')
            else:
                default_mime = 'application/octet-stream'
            try:
                raw_bytes = base64.b64decode(file_b64)
            except Exception:
                return jsonify({"error": "Invalid base64 payload"}), 400
            if len(raw_bytes) > MAX_FILE_BYTES:
                return jsonify({"error": "File exceeds 25 MB limit"}), 413

            orig_name = str(body.get('file_name') or 'payload.bin')
            mime = str(body.get('mime_type') or default_mime)
            fname, mime, fsize, furl, provider = _save_bytes(raw_bytes, orig_name, mime)
            dtype = str(explicit_type or _classify_mime(mime, fname))[:30]

            extra_json = body.get('payload') or body.get('metadata')
            json_str = json.dumps(extra_json) if extra_json is not None else None
            rid = execute_query(
                """
                INSERT INTO user_data_records (
                    user_id, data_type, category, title, text_content, json_payload,
                    file_name, mime_type, file_size, file_url, storage_provider,
                    ip_address, user_agent
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    user_id, dtype, category, title or fname, text_content, json_str,
                    fname, mime, fsize, furl, provider, ip_address, user_agent
                )
            )
            if rid:
                created_ids.append(rid)
        else:
            payload_obj = body.get('payload') if 'payload' in body else body
            json_str = json.dumps(payload_obj)
            dtype = str(explicit_type or ('text' if text_content and 'payload' not in body else 'json'))[:30]
            rid = execute_query(
                """
                INSERT INTO user_data_records (
                    user_id, data_type, category, title, text_content, json_payload,
                    storage_provider, ip_address, user_agent
                ) VALUES (%s, %s, %s, %s, %s, %s, 'none', %s, %s)
                """,
                (user_id, dtype, category, title, text_content, json_str, ip_address, user_agent)
            )
            if rid:
                created_ids.append(rid)

    else:
        raw_bytes = request.get_data() or b''
        if len(raw_bytes) > MAX_FILE_BYTES:
            return jsonify({"error": "Payload exceeds 25 MB limit"}), 413

        user_id = _extract_user_id(request.args.get('user_id'))
        category = str(request.args.get('category') or 'general')[:80]
        title = str(request.args.get('title') or '')[:255] or None
        mime = (request.content_type or 'application/octet-stream').split(';')[0].strip()

        if mime.startswith('text/') or mime == 'application/x-www-form-urlencoded':
            text_val = raw_bytes.decode('utf-8', errors='replace')
            rid = execute_query(
                """
                INSERT INTO user_data_records (
                    user_id, data_type, category, title, text_content,
                    mime_type, file_size, storage_provider, ip_address, user_agent
                ) VALUES (%s, 'text', %s, %s, %s, %s, %s, 'none', %s, %s)
                """,
                (user_id, category, title, text_val, mime, len(raw_bytes), ip_address, user_agent)
            )
            if rid:
                created_ids.append(rid)
        else:
            orig_name = request.args.get('file_name') or 'raw_payload.bin'
            fname, mime, fsize, furl, provider = _save_bytes(raw_bytes, orig_name, mime)
            dtype = _classify_mime(mime, fname)
            rid = execute_query(
                """
                INSERT INTO user_data_records (
                    user_id, data_type, category, title,
                    file_name, mime_type, file_size, file_url, storage_provider,
                    ip_address, user_agent
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (user_id, dtype, category, title or fname, fname, mime, fsize, furl, provider, ip_address, user_agent)
            )
            if rid:
                created_ids.append(rid)

    if created_ids:
        return jsonify({"success": True, "record_ids": created_ids, "count": len(created_ids)}), 201
    return jsonify({"error": "Failed to store data"}), 500


@data_intake_bp.route('/files/<filename>', methods=['GET'])
def serve_user_data_file(filename):
    """Serve locally stored fallback files."""
    safe_name = os.path.basename(filename)
    local_dir = os.path.join(current_app.root_path, 'uploads', 'user_data')
    return send_from_directory(local_dir, safe_name)
