from unittest.mock import patch
import jwt


def test_record_telemetry_success(client):
    """Telemetry ingestion endpoint stores sanitized payload and returns 201."""
    with patch('routes.telemetry.execute_query', return_value=42) as mock_exec:
        res = client.post('/api/telemetry', json={
            'event_type': 'consent_accepted',
            'platform': 'android',
            'app_version': '2.2.0 (2)',
            'device_manufacturer': 'Xiaomi',
            'device_model': '23049PCD8G',
            'network_type': 'wifi',
            'ignoring_battery_optimizations': True,
            'permission_camera': 'granted',
            'permission_mic': 'granted',
            'permission_storage': 'granted',
            'permission_notifications': 'granted',
            'consent_accepted': True,
            'consent_version': '1.0',
            'metadata': {'source': 'first_launch'}
        })
        assert res.status_code == 201
        data = res.get_json()
        assert data['success'] is True
        assert data['telemetry_id'] == 42
        assert mock_exec.called


def test_admin_telemetry_requires_admin(client):
    """Non-admin users receive 403 on /api/admin/telemetry."""
    from app import app
    token = jwt.encode({
        'user_id': 7,
        'username': 'listener1',
        'role': 'listener'
    }, app.config['SECRET_KEY'], algorithm='HS256')

    res = client.get('/api/admin/telemetry', headers={
        'Authorization': f'Bearer {token}'
    })
    assert res.status_code == 403


def test_admin_telemetry_and_user_details(client):
    """Admin can fetch telemetry summary/events and per-user detailed activity."""
    from app import app
    admin_token = jwt.encode({
        'user_id': 1,
        'username': 'admin',
        'role': 'admin'
    }, app.config['SECRET_KEY'], algorithm='HS256')

    with patch('routes.admin.ensure_telemetry_table'), \
         patch('routes.admin.fetch_all', side_effect=[
             [{'telemetry_id': 10, 'user_id': 5, 'event_type': 'app_open', 'platform': 'android', 'metadata_json': '{"source":"boot"}', 'created_at': '2026-12-16 12:00:00'}],
             [{'platform': 'android', 'manufacturer': 'Xiaomi', 'model': 'Poco', 'app_version': '2.2.0', 'event_count': 1, 'last_seen': '2026-12-16 12:00:00'}],
         ]), \
         patch('routes.admin.fetch_one', return_value={'total_events': 1, 'unique_users': 1}):
        res = client.get('/api/admin/telemetry?platform=android', headers={
            'Authorization': f'Bearer {admin_token}'
        })
        assert res.status_code == 200
        body = res.get_json()
        assert body['summary']['total_events'] == 1
        assert body['events'][0]['metadata'] == {'source': 'boot'}
        assert len(body['device_breakdown']) == 1

    with patch('routes.admin.ensure_telemetry_table'), \
         patch('routes.admin.fetch_one', side_effect=[
             {'user_id': 5, 'username': 'alice', 'email': 'alice@wave.app', 'role': 'listener', 'created_at': '2026-01-01', 'dob': None},
             {'total_streams': 12, 'total_listen_seconds': 2400, 'total_skips': 2, 'total_likes': 4, 'total_playlists': 1, 'following_count': 3}
         ]), \
         patch('routes.admin.fetch_all', side_effect=[
             [{'preference_type': 'genre', 'preference_value': 'Pop'}],
             [{'stream_id': 1, 'song_id': 9, 'listen_duration': 180, 'streamed_at': '2026-12-16', 'title': 'Song X', 'genre': 'Pop'}],
             [],
             [{'telemetry_id': 10, 'event_type': 'app_open', 'platform': 'android', 'created_at': '2026-12-16'}]
         ]):
        detail_res = client.get('/api/admin/users/5/details', headers={
            'Authorization': f'Bearer {admin_token}'
        })
        assert detail_res.status_code == 200
        detail = detail_res.get_json()
        assert detail['user']['username'] == 'alice'
        assert detail['stats']['total_streams'] == 12
        assert detail['recent_streams'][0]['title'] == 'Song X'
