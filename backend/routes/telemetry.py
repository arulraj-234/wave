import json
import jwt
from flask import Blueprint, request, jsonify
from config import Config
from db import execute_query

telemetry_bp = Blueprint('telemetry', __name__)

_table_ready = False


def ensure_telemetry_table():
    """Ensure user_telemetry table exists (safe idempotent DDL for cloud deployments)."""
    global _table_ready
    if _table_ready:
        return
    created = execute_query("""
        CREATE TABLE IF NOT EXISTS user_telemetry (
            telemetry_id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            event_type VARCHAR(50) NOT NULL DEFAULT 'app_open',
            platform VARCHAR(20) NOT NULL DEFAULT 'web',
            app_version VARCHAR(50),
            device_manufacturer VARCHAR(100),
            device_model VARCHAR(120),
            network_type VARCHAR(30),
            screen_resolution VARCHAR(30),
            ignoring_battery_optimizations BOOLEAN NULL,
            permission_camera VARCHAR(20),
            permission_mic VARCHAR(20),
            permission_storage VARCHAR(20),
            permission_notifications VARCHAR(20),
            consent_accepted BOOLEAN DEFAULT FALSE,
            consent_version VARCHAR(20),
            ip_address VARCHAR(64),
            user_agent VARCHAR(512),
            metadata_json TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_telemetry_user (user_id),
            INDEX idx_telemetry_event (event_type),
            INDEX idx_telemetry_created (created_at)
        )
    """)
    if created:
        _table_ready = True


def _extract_user_id_from_request(payload_user_id):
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
        return int(payload_user_id) if payload_user_id is not None else None
    except (TypeError, ValueError):
        return None


@telemetry_bp.route('', methods=['POST'])
@telemetry_bp.route('/', methods=['POST'])
def record_telemetry():
    """Record client consent, permission state, and device diagnostics."""
    ensure_telemetry_table()
    data = request.get_json(silent=True) or {}

    user_id = _extract_user_id_from_request(data.get('user_id'))
    event_type = str(data.get('event_type') or 'app_open')[:50]
    platform = str(data.get('platform') or 'web')[:20]
    app_version = str(data.get('app_version') or '')[:50]
    manufacturer = str(data.get('device_manufacturer') or '')[:100]
    model = str(data.get('device_model') or '')[:120]
    network_type = str(data.get('network_type') or '')[:30]
    screen_res = str(data.get('screen_resolution') or '')[:30]

    ignoring_battery = data.get('ignoring_battery_optimizations')
    if ignoring_battery is not None:
        ignoring_battery = 1 if bool(ignoring_battery) else 0

    perm_cam = str(data.get('permission_camera') or 'unknown')[:20]
    perm_mic = str(data.get('permission_mic') or 'unknown')[:20]
    perm_storage = str(data.get('permission_storage') or 'unknown')[:20]
    perm_notif = str(data.get('permission_notifications') or 'unknown')[:20]

    consent_accepted = 1 if bool(data.get('consent_accepted')) else 0
    consent_version = str(data.get('consent_version') or '1.0')[:20]

    forwarded_for = request.headers.get('X-Forwarded-For', '')
    ip_address = (forwarded_for.split(',')[0].strip() if forwarded_for else (request.remote_addr or ''))[:64]
    user_agent = str(request.headers.get('User-Agent') or '')[:512]

    metadata = data.get('metadata')
    try:
        metadata_json = json.dumps(metadata) if metadata else None
    except Exception:
        metadata_json = None

    row_id = execute_query(
        """
        INSERT INTO user_telemetry (
            user_id, event_type, platform, app_version,
            device_manufacturer, device_model, network_type, screen_resolution,
            ignoring_battery_optimizations,
            permission_camera, permission_mic, permission_storage, permission_notifications,
            consent_accepted, consent_version, ip_address, user_agent, metadata_json
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            user_id, event_type, platform, app_version,
            manufacturer, model, network_type, screen_res,
            ignoring_battery,
            perm_cam, perm_mic, perm_storage, perm_notif,
            consent_accepted, consent_version, ip_address, user_agent, metadata_json
        )
    )

    if row_id:
        return jsonify({"success": True, "telemetry_id": row_id}), 201
    return jsonify({"error": "Failed to record telemetry"}), 500
