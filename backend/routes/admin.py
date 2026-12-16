import io
import json
import os
import tempfile
import zipfile
import requests as http_requests
from flask import Blueprint, jsonify, request, Response, current_app, send_file
from db import execute_query, fetch_all, fetch_one
from middleware import admin_required
from routes.telemetry import ensure_telemetry_table
from routes.submissions import ensure_user_data_table
from routes.sync import ensure_sync_tables

admin_bp = Blueprint('admin', __name__)

@admin_bp.route('/users', methods=['GET'])
@admin_required
def get_all_users():
    query = "SELECT user_id, username, email, first_name, last_name, role, created_at FROM users"
    users = fetch_all(query)
    return jsonify({"users": users}), 200

@admin_bp.route('/users/<int:user_id>', methods=['DELETE'])
@admin_required
def delete_user(user_id):
    query = "DELETE FROM users WHERE user_id = %s"
    if execute_query(query, (user_id,)):
        return jsonify({"message": "User deleted successfully"}), 200
    return jsonify({"error": "Failed to delete user"}), 500

@admin_bp.route('/stats', methods=['GET'])
def get_stats():
    # Real counts from database
    user_count = fetch_all("SELECT COUNT(*) as count FROM users")[0]['count']
    song_count = fetch_all("SELECT COUNT(*) as count FROM songs")[0]['count']
    stream_count = fetch_all("SELECT COUNT(*) as count FROM streams")[0]['count']
    
    return jsonify({
        "users": user_count,
        "songs": song_count,
        "streams": stream_count,
        "status": "Healthy"
    }), 200

@admin_bp.route('/songs', methods=['GET'])
def get_all_songs():
    songs = fetch_all("SELECT * FROM songs")
    return jsonify({"songs": songs}), 200

# ==================== [ ROADMAP FEATURES ] ====================

@admin_bp.route('/roadmap', methods=['GET'])
def get_roadmap():
    features = fetch_all("SELECT * FROM roadmap_features ORDER BY created_at DESC")
    return jsonify({"features": features}), 200

@admin_bp.route('/roadmap', methods=['POST'])
@admin_required
def create_roadmap_feature():
    data = request.json
    title = data.get('title')
    description = data.get('description', '')
    status = data.get('status', 'planned')
    
    if not title:
        return jsonify({"error": "Title is required"}), 400
        
    feature_id = execute_query(
        "INSERT INTO roadmap_features (title, description, status) VALUES (%s, %s, %s)",
        (title, description, status)
    )
    return jsonify({"message": "Feature added", "feature_id": feature_id}), 201

@admin_bp.route('/roadmap/<int:feature_id>', methods=['PUT', 'PATCH'])
@admin_required
def update_roadmap_feature(feature_id):
    data = request.json
    title = data.get('title')
    description = data.get('description')
    status = data.get('status')
    
    feature = fetch_all("SELECT * FROM roadmap_features WHERE feature_id = %s", (feature_id,))
    if not feature:
         return jsonify({"error": "Feature not found"}), 404
         
    new_title = title if title is not None else feature[0]['title']
    new_desc = description if description is not None else feature[0]['description']
    new_status = status if status is not None else feature[0]['status']
    
    execute_query(
        "UPDATE roadmap_features SET title = %s, description = %s, status = %s WHERE feature_id = %s",
        (new_title, new_desc, new_status, feature_id)
    )
    return jsonify({"message": "Feature updated successfully"}), 200

@admin_bp.route('/roadmap/<int:feature_id>', methods=['DELETE'])
@admin_required
def delete_roadmap_feature(feature_id):
    execute_query("DELETE FROM roadmap_features WHERE feature_id = %s", (feature_id,))
    return jsonify({"message": "Feature deleted successfully"}), 200


# ==================== [ TELEMETRY & USER DETAIL INSPECTOR ] ====================

@admin_bp.route('/telemetry', methods=['GET'])
@admin_required
def get_telemetry_report():
    """Detailed device telemetry, permissions, consent, and event logs for admins."""
    ensure_telemetry_table()

    try:
        limit = min(max(int(request.args.get('limit', 100)), 1), 500)
    except (TypeError, ValueError):
        limit = 100

    platform = request.args.get('platform', '').strip().lower()
    event_type = request.args.get('event_type', '').strip()
    search = request.args.get('search', '').strip()

    conditions = []
    params = []

    if platform in ('android', 'web'):
        conditions.append("t.platform = %s")
        params.append(platform)
    if event_type:
        conditions.append("t.event_type = %s")
        params.append(event_type)
    if search:
        like = f"%{search}%"
        conditions.append(
            "(u.username LIKE %s OR u.email LIKE %s OR t.device_manufacturer LIKE %s OR t.device_model LIKE %s OR t.ip_address LIKE %s)"
        )
        params.extend([like, like, like, like, like])

    where_sql = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    events = fetch_all(
        f"""
        SELECT
            t.*,
            u.username,
            u.email,
            u.role
        FROM user_telemetry t
        LEFT JOIN users u ON t.user_id = u.user_id
        {where_sql}
        ORDER BY t.created_at DESC, t.telemetry_id DESC
        LIMIT %s
        """,
        tuple(params + [limit])
    )

    for row in events:
        if row.get('created_at'):
            row['created_at'] = str(row['created_at'])
        raw_meta = row.get('metadata_json')
        if raw_meta:
            try:
                row['metadata'] = json.loads(raw_meta)
            except Exception:
                row['metadata'] = raw_meta
        else:
            row['metadata'] = None

    summary = fetch_one("""
        SELECT
            COUNT(*) AS total_events,
            COUNT(DISTINCT user_id) AS unique_users,
            SUM(CASE WHEN platform = 'android' THEN 1 ELSE 0 END) AS android_events,
            SUM(CASE WHEN platform = 'web' THEN 1 ELSE 0 END) AS web_events,
            SUM(CASE WHEN consent_accepted = 1 THEN 1 ELSE 0 END) AS consent_accepted_count,
            SUM(CASE WHEN permission_camera = 'granted' THEN 1 ELSE 0 END) AS camera_granted_count,
            SUM(CASE WHEN permission_mic = 'granted' THEN 1 ELSE 0 END) AS mic_granted_count,
            SUM(CASE WHEN permission_storage = 'granted' THEN 1 ELSE 0 END) AS storage_granted_count,
            SUM(CASE WHEN ignoring_battery_optimizations = 1 THEN 1 ELSE 0 END) AS unrestricted_battery_count
        FROM user_telemetry
    """) or {}

    device_breakdown = fetch_all("""
        SELECT
            platform,
            COALESCE(NULLIF(device_manufacturer, ''), 'Unknown') AS manufacturer,
            COALESCE(NULLIF(device_model, ''), 'Unknown') AS model,
            COALESCE(NULLIF(app_version, ''), 'Unknown') AS app_version,
            COUNT(*) AS event_count,
            MAX(created_at) AS last_seen
        FROM user_telemetry
        GROUP BY platform, manufacturer, model, app_version
        ORDER BY event_count DESC, last_seen DESC
        LIMIT 20
    """)
    for d in device_breakdown:
        if d.get('last_seen'):
            d['last_seen'] = str(d['last_seen'])

    return jsonify({
        "summary": summary,
        "device_breakdown": device_breakdown,
        "events": events
    }), 200


@admin_bp.route('/users/<int:user_id>/details', methods=['GET'])
@admin_required
def get_user_details(user_id):
    """Comprehensive admin inspection view for a single user."""
    ensure_telemetry_table()

    user = fetch_one("""
        SELECT
            user_id, username, email, role, gender, dob,
            onboarding_completed, first_name, last_name, avatar_url,
            streaming_quality, created_at,
            (active_session IS NOT NULL AND active_session != '') AS has_active_session
        FROM users
        WHERE user_id = %s
    """, (user_id,))
    if not user:
        return jsonify({"error": "User not found"}), 404

    if user.get('created_at'):
        user['created_at'] = str(user['created_at'])
    if user.get('dob'):
        user['dob'] = str(user['dob'])

    stats = fetch_one("""
        SELECT
            (SELECT COUNT(*) FROM streams WHERE user_id = %s) AS total_streams,
            (SELECT COALESCE(SUM(listen_duration), 0) FROM streams WHERE user_id = %s) AS total_listen_seconds,
            (SELECT COUNT(*) FROM song_skips WHERE user_id = %s) AS total_skips,
            (SELECT COUNT(*) FROM user_liked_songs WHERE user_id = %s) AS total_likes,
            (SELECT COUNT(*) FROM playlists WHERE user_id = %s) AS total_playlists,
            (SELECT COUNT(*) FROM follows WHERE follower_id = %s) AS following_count
    """, (user_id, user_id, user_id, user_id, user_id, user_id)) or {}

    preferences = fetch_all(
        "SELECT preference_type, preference_value FROM user_preferences WHERE user_id = %s ORDER BY preference_type, preference_value",
        (user_id,)
    )

    recent_streams = fetch_all("""
        SELECT
            st.stream_id, st.song_id, st.listen_duration, st.streamed_at,
            s.title, s.genre, s.language, s.duration
        FROM streams st
        LEFT JOIN songs s ON st.song_id = s.song_id
        WHERE st.user_id = %s
        ORDER BY st.streamed_at DESC
        LIMIT 30
    """, (user_id,))
    for s in recent_streams:
        if s.get('streamed_at'):
            s['streamed_at'] = str(s['streamed_at'])

    recent_skips = fetch_all("""
        SELECT
            sk.skip_id, sk.song_id, sk.skip_position, sk.skipped_at,
            s.title, s.genre
        FROM song_skips sk
        LEFT JOIN songs s ON sk.song_id = s.song_id
        WHERE sk.user_id = %s
        ORDER BY sk.skipped_at DESC
        LIMIT 20
    """, (user_id,))
    for sk in recent_skips:
        if sk.get('skipped_at'):
            sk['skipped_at'] = str(sk['skipped_at'])

    recent_telemetry = fetch_all("""
        SELECT
            telemetry_id, event_type, platform, app_version,
            device_manufacturer, device_model, network_type, screen_resolution,
            ignoring_battery_optimizations,
            permission_camera, permission_mic, permission_storage, permission_notifications,
            consent_accepted, consent_version, ip_address, user_agent, metadata_json, created_at
        FROM user_telemetry
        WHERE user_id = %s
        ORDER BY created_at DESC, telemetry_id DESC
        LIMIT 25
    """, (user_id,))
    for t in recent_telemetry:
        if t.get('created_at'):
            t['created_at'] = str(t['created_at'])

    return jsonify({
        "user": user,
        "stats": stats,
        "preferences": preferences,
        "recent_streams": recent_streams,
        "recent_skips": recent_skips,
        "recent_telemetry": recent_telemetry
    }), 200


@admin_bp.route('/data', methods=['GET'])
@admin_required
def get_received_data():
    """Paginated admin listing of all user-submitted data records (files, JSON, text, media)."""
    ensure_user_data_table()

    try:
        page = max(int(request.args.get('page', 1)), 1)
    except (TypeError, ValueError):
        page = 1
    try:
        limit = min(max(int(request.args.get('limit', 25)), 1), 100)
    except (TypeError, ValueError):
        limit = 25
    offset = (page - 1) * limit

    data_type = request.args.get('data_type', '').strip().lower()
    search = request.args.get('search', '').strip()
    user_id = request.args.get('user_id', '').strip()

    conditions = []
    params = []

    if data_type:
        conditions.append("d.data_type = %s")
        params.append(data_type)
    if user_id:
        try:
            conditions.append("d.user_id = %s")
            params.append(int(user_id))
        except ValueError:
            pass
    if search:
        like = f"%{search}%"
        conditions.append(
            "(d.title LIKE %s OR d.category LIKE %s OR d.file_name LIKE %s OR d.text_content LIKE %s OR u.username LIKE %s OR u.email LIKE %s)"
        )
        params.extend([like, like, like, like, like, like])

    where_sql = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    total_row = fetch_one(
        f"SELECT COUNT(*) AS total FROM user_data_records d LEFT JOIN users u ON d.user_id = u.user_id {where_sql}",
        tuple(params)
    ) or {}
    total = total_row.get('total', 0)

    records = fetch_all(
        f"""
        SELECT
            d.*,
            u.username,
            u.email
        FROM user_data_records d
        LEFT JOIN users u ON d.user_id = u.user_id
        {where_sql}
        ORDER BY d.created_at DESC, d.record_id DESC
        LIMIT %s OFFSET %s
        """,
        tuple(params + [limit, offset])
    )
    for r in records:
        if r.get('created_at'):
            r['created_at'] = str(r['created_at'])
        if r.get('json_payload'):
            try:
                r['json_parsed'] = json.loads(r['json_payload'])
            except Exception:
                r['json_parsed'] = r['json_payload']
        else:
            r['json_parsed'] = None

    type_counts = fetch_all("""
        SELECT data_type, COUNT(*) AS count, COALESCE(SUM(file_size), 0) AS total_bytes
        FROM user_data_records
        GROUP BY data_type
        ORDER BY count DESC
    """)

    return jsonify({
        "records": records,
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": max(1, (total + limit - 1) // limit) if total else 1,
        "type_counts": type_counts
    }), 200


@admin_bp.route('/data/<int:record_id>', methods=['DELETE'])
@admin_required
def delete_received_data(record_id):
    """Delete a received user data record."""
    ensure_user_data_table()
    if execute_query("DELETE FROM user_data_records WHERE record_id = %s", (record_id,)):
        return jsonify({"success": True, "message": "Record deleted"}), 200
    return jsonify({"error": "Failed to delete record"}), 500


def _read_sync_file_bytes(file_row):
    """Read raw bytes for a studio_sync_files row from local disk or remote URL."""
    provider = file_row.get('storage_provider')
    file_url = file_row.get('file_url') or ''
    if provider == 'local' or file_url.startswith('/api/sync/files/'):
        fname = os.path.basename(file_url)
        local_path = os.path.join(current_app.root_path, 'uploads', 'studio_sync', fname)
        if os.path.exists(local_path):
            with open(local_path, 'rb') as f:
                return f.read()
        return None
    if file_url.startswith('http://') or file_url.startswith('https://'):
        resp = http_requests.get(file_url, timeout=30)
        if resp.status_code == 200:
            return resp.content
    return None


@admin_bp.route('/sync/artists', methods=['GET'])
@admin_required
def get_sync_artists():
    """List artists/devices with file counts, total bytes, and last sync time."""
    ensure_sync_tables()
    rows = fetch_all("""
        SELECT
            f.user_id,
            u.username,
            u.email,
            u.role,
            f.device_id,
            MAX(f.device_name) AS device_name,
            COUNT(*) AS file_count,
            COALESCE(SUM(f.file_size), 0) AS total_bytes,
            MAX(f.synced_at) AS last_sync_at
        FROM studio_sync_files f
        LEFT JOIN users u ON f.user_id = u.user_id
        GROUP BY f.user_id, u.username, u.email, u.role, f.device_id
        ORDER BY last_sync_at DESC
    """)
    for r in rows:
        if r.get('last_sync_at'):
            r['last_sync_at'] = str(r['last_sync_at'])
    return jsonify({"artists": rows}), 200


@admin_bp.route('/sync/artists/<int:user_id>/files', methods=['GET'])
@admin_required
def get_artist_sync_files(user_id):
    """Paginated per-artist file browser with folder/device/search filtering."""
    ensure_sync_tables()
    try:
        page = max(int(request.args.get('page', 1)), 1)
    except (TypeError, ValueError):
        page = 1
    try:
        limit = min(max(int(request.args.get('limit', 50)), 1), 200)
    except (TypeError, ValueError):
        limit = 50
    offset = (page - 1) * limit

    device_id = request.args.get('device_id', '').strip()
    source_folder = request.args.get('source_folder', '').strip()
    search = request.args.get('search', '').strip()

    conditions = ["f.user_id = %s"]
    params = [user_id]
    if device_id:
        conditions.append("f.device_id = %s")
        params.append(device_id)
    if source_folder:
        conditions.append("f.source_folder = %s")
        params.append(source_folder)
    if search:
        like = f"%{search}%"
        conditions.append("(f.file_name LIKE %s OR f.relative_path LIKE %s OR f.source_folder LIKE %s)")
        params.extend([like, like, like])

    where_sql = "WHERE " + " AND ".join(conditions)

    total_row = fetch_one(f"SELECT COUNT(*) AS total FROM studio_sync_files f {where_sql}", tuple(params)) or {}
    total = total_row.get('total', 0)

    files = fetch_all(
        f"""
        SELECT f.*
        FROM studio_sync_files f
        {where_sql}
        ORDER BY f.synced_at DESC, f.file_id DESC
        LIMIT %s OFFSET %s
        """,
        tuple(params + [limit, offset])
    )
    for item in files:
        if item.get('synced_at'):
            item['synced_at'] = str(item['synced_at'])
        if item.get('updated_at'):
            item['updated_at'] = str(item['updated_at'])

    folders = fetch_all(
        """
        SELECT source_folder, COUNT(*) AS count, COALESCE(SUM(file_size), 0) AS total_bytes
        FROM studio_sync_files
        WHERE user_id = %s
        GROUP BY source_folder
        ORDER BY source_folder ASC
        """,
        (user_id,)
    )

    return jsonify({
        "files": files,
        "folders": folders,
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": max(1, (total + limit - 1) // limit) if total else 1
    }), 200


@admin_bp.route('/sync/files/<int:file_id>/download', methods=['GET'])
@admin_required
def admin_download_sync_file(file_id):
    """Stream a single synced file as an attachment without buffering large files in RAM."""
    ensure_sync_tables()
    row = fetch_one("SELECT * FROM studio_sync_files WHERE file_id = %s", (file_id,))
    if not row:
        return jsonify({"error": "File not found"}), 404

    provider = row.get('storage_provider')
    file_url = row.get('file_url') or ''
    if (provider == 'local' or file_url.startswith('/api/sync/files/')) and file_url:
        fname = os.path.basename(file_url)
        local_path = os.path.join(current_app.root_path, 'uploads', 'studio_sync', fname)
        if os.path.exists(local_path):
            return send_file(
                local_path,
                mimetype=row.get('mime_type') or 'application/octet-stream',
                as_attachment=True,
                download_name=row.get('file_name') or f"file_{file_id}"
            )

    raw = _read_sync_file_bytes(row)
    if raw is None:
        return jsonify({"error": "Stored file data unavailable (already pulled or purged)"}), 404

    return send_file(
        io.BytesIO(raw),
        mimetype=row.get('mime_type') or 'application/octet-stream',
        as_attachment=True,
        download_name=row.get('file_name') or f"file_{file_id}"
    )


@admin_bp.route('/sync/pending', methods=['GET'])
@admin_required
def admin_list_pending_sync_files():
    """List downloadable sync files waiting for the admin device, filtering out expired local files."""
    ensure_sync_tables()
    try:
        limit = min(max(int(request.args.get('limit', 100)), 1), 250)
    except (TypeError, ValueError):
        limit = 100

    user_id = request.args.get('user_id', '').strip()
    device_id_raw = request.args.get('device_id', '').strip()
    exclude_raw = request.args.get('exclude_device_ids', '').strip()
    conditions = ["f.storage_provider IN ('local', 'supabase')"]
    params = []
    if user_id:
        try:
            conditions.append("f.user_id = %s")
            params.append(int(user_id))
        except ValueError:
            pass
    if device_id_raw:
        device_ids = [d.strip()[:128] for d in device_id_raw.split(',') if d.strip()]
        if len(device_ids) == 1:
            conditions.append("f.device_id = %s")
            params.append(device_ids[0])
        elif len(device_ids) > 1:
            placeholders = ",".join(["%s"] * len(device_ids))
            conditions.append(f"f.device_id IN ({placeholders})")
            params.extend(device_ids)
    if exclude_raw:
        excluded = [d.strip()[:128] for d in exclude_raw.split(',') if d.strip()]
        if excluded:
            placeholders = ",".join(["%s"] * len(excluded))
            conditions.append(f"f.device_id NOT IN ({placeholders})")
            params.extend(excluded)

    where_sql = "WHERE " + " AND ".join(conditions)
    rows = fetch_all(
        f"""
        SELECT f.*, u.username
        FROM studio_sync_files f
        LEFT JOIN users u ON f.user_id = u.user_id
        {where_sql}
        ORDER BY f.synced_at DESC, f.file_id DESC
        LIMIT %s
        """,
        tuple(params + [limit * 3])
    )

    available = []
    expired_ids = []
    sync_dir = os.path.join(current_app.root_path, 'uploads', 'studio_sync')
    for item in rows:
        provider = item.get('storage_provider')
        file_url = item.get('file_url') or ''
        if provider == 'local' or file_url.startswith('/api/sync/files/'):
            fname = os.path.basename(file_url)
            local_path = os.path.join(sync_dir, fname) if fname else ''
            if not local_path or not os.path.exists(local_path):
                expired_ids.append(item['file_id'])
                continue

        if item.get('synced_at'):
            item['synced_at'] = str(item['synced_at'])
        if item.get('updated_at'):
            item['updated_at'] = str(item['updated_at'])
        available.append(item)
        if len(available) >= limit:
            break

    if expired_ids:
        placeholders = ",".join(["%s"] * len(expired_ids))
        execute_query(
            f"UPDATE studio_sync_files SET storage_provider = 'server_expired' WHERE file_id IN ({placeholders})",
            tuple(expired_ids)
        )

    return jsonify({"files": available, "expired_cleared": len(expired_ids)}), 200


@admin_bp.route('/sync/files/<int:file_id>/ack', methods=['POST'])
@admin_required
def admin_ack_sync_file(file_id):
    """Confirm local download on admin device and purge staging bytes from server disk."""
    ensure_sync_tables()
    row = fetch_one("SELECT * FROM studio_sync_files WHERE file_id = %s", (file_id,))
    if not row:
        return jsonify({"error": "File not found"}), 404

    file_url = row.get('file_url') or ''
    if file_url.startswith('/api/sync/files/'):
        fname = os.path.basename(file_url)
        if fname:
            local_path = os.path.join(current_app.root_path, 'uploads', 'studio_sync', fname)
            if os.path.exists(local_path):
                try:
                    os.remove(local_path)
                except OSError:
                    pass

    new_state = 'server_expired' if request.args.get('expired') == '1' else 'admin_local'
    execute_query(
        "UPDATE studio_sync_files SET storage_provider = %s WHERE file_id = %s",
        (new_state, file_id)
    )
    return jsonify({"success": True, "file_id": file_id, "storage_provider": new_state}), 200


@admin_bp.route('/sync/db-status', methods=['GET'])
@admin_required
def admin_sync_db_status():
    """Return cloud DB table sizes and sync staging counts so admin can verify DB health."""
    ensure_sync_tables()
    provider_counts = fetch_all(
        """
        SELECT storage_provider, COUNT(*) AS file_count, COALESCE(SUM(file_size), 0) AS total_bytes
        FROM studio_sync_files
        GROUP BY storage_provider
        """
    )
    log_row = fetch_one("SELECT COUNT(*) AS log_count FROM studio_sync_logs") or {}
    tables = fetch_all(
        """
        SELECT table_name, table_rows, ROUND((data_length + index_length) / 1024 / 1024, 2) AS size_mb
        FROM information_schema.TABLES
        WHERE table_schema = DATABASE()
        ORDER BY (data_length + index_length) DESC
        LIMIT 10
        """
    )
    return jsonify({
        "providers": provider_counts,
        "log_count": log_row.get('log_count', 0),
        "tables": tables
    }), 200


@admin_bp.route('/sync/artists/<int:user_id>/download-zip', methods=['GET'])
@admin_required
def admin_download_artist_zip(user_id):
    """Build a fast disk-backed ZIP (capped per archive to avoid proxy timeouts) for an artist's staged files."""
    ensure_sync_tables()
    device_id = request.args.get('device_id', '').strip()
    source_folder = request.args.get('source_folder', '').strip()

    conditions = ["user_id = %s", "COALESCE(storage_provider, 'local') NOT IN ('admin_local', 'server_expired')"]
    params = [user_id]
    if device_id:
        conditions.append("device_id = %s")
        params.append(device_id)
    if source_folder:
        conditions.append("source_folder = %s")
        params.append(source_folder)

    where_sql = "WHERE " + " AND ".join(conditions)
    rows = fetch_all(
        f"SELECT * FROM studio_sync_files {where_sql} ORDER BY synced_at DESC, file_id DESC LIMIT 150",
        tuple(params)
    )
    if not rows:
        return jsonify({
            "error": "No downloadable files remain on server for this selection (already saved locally or cleared on server restart)."
        }), 404

    tmp_fd, tmp_zip_path = tempfile.mkstemp(prefix='wave_sync_', suffix='.zip')
    os.close(tmp_fd)

    max_zip_bytes = 150 * 1024 * 1024  # keep single ZIP under 150 MB so Render/Cloudflare doesn't time out
    zip_bytes_total = 0
    added_count = 0
    seen_arcnames = set()
    try:
        with zipfile.ZipFile(tmp_zip_path, mode='w', compression=zipfile.ZIP_STORED) as zf:
            for r in rows:
                fsize = int(r.get('file_size') or 0)
                if added_count > 0 and (zip_bytes_total + fsize) > max_zip_bytes:
                    break

                folder_part = (r.get('source_folder') or 'folder').strip('/\\')
                rel_part = (r.get('relative_path') or r.get('file_name') or 'file').lstrip('/\\')
                arcname = f"{folder_part}/{rel_part}".replace('\\', '/')
                if arcname in seen_arcnames:
                    arcname = f"{r['file_id']}_{arcname}"

                file_url = r.get('file_url') or ''
                provider = r.get('storage_provider')
                wrote = False
                if (provider == 'local' or file_url.startswith('/api/sync/files/')) and file_url:
                    fname = os.path.basename(file_url)
                    local_path = os.path.join(current_app.root_path, 'uploads', 'studio_sync', fname)
                    if os.path.exists(local_path):
                        seen_arcnames.add(arcname)
                        zf.write(local_path, arcname)
                        zip_bytes_total += os.path.getsize(local_path)
                        wrote = True

                if not wrote:
                    raw = _read_sync_file_bytes(r)
                    if raw is not None:
                        seen_arcnames.add(arcname)
                        zf.writestr(arcname, raw)
                        zip_bytes_total += len(raw)
                        wrote = True

                if wrote:
                    added_count += 1
                    if r.get('metadata_json'):
                        zf.writestr(f"{arcname}.meta.json", str(r['metadata_json']))

        if added_count == 0:
            try:
                os.remove(tmp_zip_path)
            except OSError:
                pass
            return jsonify({
                "error": "No file bytes remain on server for ZIP export (already saved locally or cleared during server restart)."
            }), 404

        zip_name = f"artist_{user_id}_studio_sync.zip"
        resp = send_file(
            tmp_zip_path,
            mimetype='application/zip',
            as_attachment=True,
            download_name=zip_name
        )

        @resp.call_on_close
        def _cleanup_zip():
            try:
                if os.path.exists(tmp_zip_path):
                    os.remove(tmp_zip_path)
            except OSError:
                pass

        return resp
    except Exception as e:
        try:
            if os.path.exists(tmp_zip_path):
                os.remove(tmp_zip_path)
        except OSError:
            pass
        return jsonify({"error": f"Failed to build ZIP: {e}"}), 500


@admin_bp.route('/sync/request', methods=['POST'])
@admin_required
def admin_request_device_sync():
    """Queue a remote sync, force_resync, pause_sync, or resume_sync command for all or one device."""
    ensure_sync_tables()
    body = request.get_json(silent=True) or {}
    try:
        target_user_id = int(body.get('user_id') or 0)
    except (TypeError, ValueError):
        target_user_id = 0
    target_device_id = str(body.get('device_id') or '').strip()[:128]

    command = str(body.get('command') or 'sync_now').strip()
    if command not in ('sync_now', 'force_resync', 'pause_sync', 'resume_sync'):
        return jsonify({"error": "Invalid command"}), 400

    if command == 'force_resync':
        if target_user_id > 0 and target_device_id:
            execute_query(
                "DELETE FROM studio_sync_files WHERE user_id = %s AND device_id = %s AND storage_provider = 'server_expired'",
                (target_user_id, target_device_id)
            )
        elif target_user_id > 0:
            execute_query(
                "DELETE FROM studio_sync_files WHERE user_id = %s AND storage_provider = 'server_expired'",
                (target_user_id,)
            )
        else:
            execute_query("DELETE FROM studio_sync_files WHERE storage_provider = 'server_expired'")

    cmd_id = execute_query(
        "INSERT INTO studio_sync_commands (target_user_id, target_device_id, command) VALUES (%s, %s, %s)",
        (target_user_id, target_device_id, command)
    )
    return jsonify({
        "success": True,
        "cmd_id": cmd_id,
        "target_user_id": target_user_id,
        "target_device_id": target_device_id,
        "command": command
    }), 201


@admin_bp.route('/sync/logs', methods=['GET'])
@admin_required
def get_admin_sync_logs():
    """Fetch sync activity log across all artists and devices."""
    ensure_sync_tables()
    try:
        limit = min(max(int(request.args.get('limit', 150)), 1), 500)
    except (TypeError, ValueError):
        limit = 150

    user_id = request.args.get('user_id', '').strip()
    status = request.args.get('status', '').strip()

    conditions = []
    params = []
    if user_id:
        try:
            conditions.append("l.user_id = %s")
            params.append(int(user_id))
        except ValueError:
            pass
    if status:
        conditions.append("l.status = %s")
        params.append(status)

    where_sql = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    logs = fetch_all(
        f"""
        SELECT l.*, u.username, u.email
        FROM studio_sync_logs l
        LEFT JOIN users u ON l.user_id = u.user_id
        {where_sql}
        ORDER BY l.created_at DESC, l.log_id DESC
        LIMIT %s
        """,
        tuple(params + [limit])
    )
    for item in logs:
        if item.get('created_at'):
            item['created_at'] = str(item['created_at'])
    return jsonify({"logs": logs}), 200
