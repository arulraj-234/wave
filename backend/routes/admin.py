import json
from flask import Blueprint, jsonify, request
from db import execute_query, fetch_all, fetch_one
from middleware import admin_required
from routes.telemetry import ensure_telemetry_table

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
