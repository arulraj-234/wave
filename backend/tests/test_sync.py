import hashlib
import io
import zipfile
from unittest.mock import patch
import jwt


def _make_token(user_id=7, username='artist1', role='artist'):
    from app import app
    return jwt.encode({
        'user_id': user_id,
        'username': username,
        'role': role
    }, app.config['SECRET_KEY'], algorithm='HS256')


def test_sync_upload_requires_auth(client):
    res = client.post('/api/sync/upload', data={
        'file': (io.BytesIO(b'hello'), 'stem.wav', 'audio/wav')
    }, content_type='multipart/form-data')
    assert res.status_code == 401


def test_sync_upload_and_dedup_skip(client, tmp_path):
    from app import app
    app.root_path = str(tmp_path)
    token = _make_token()
    raw = b'RIFF0000WAVEfmt '
    expected_hash = hashlib.sha256(raw).hexdigest()

    # First upload: new file stored locally (no cloud storage)
    with patch('routes.sync.ensure_sync_tables'), \
         patch('routes.sync.fetch_one', return_value=None), \
         patch('routes.sync.execute_query', return_value=55):
        res = client.post(
            '/api/sync/upload',
            headers={'Authorization': f'Bearer {token}'},
            data={
                'device_id': 'android_abc',
                'device_name': 'Pixel 8',
                'source_folder': 'Stems',
                'relative_path': 'track1/stem.wav',
                'file_hash': expected_hash,
                'last_modified_ms': '1700000000000',
                'metadata_json': '{"source_app":"com.whatsapp","direction":"received"}',
                'file': (io.BytesIO(raw), 'stem.wav', 'audio/wav')
            },
            content_type='multipart/form-data'
        )
        assert res.status_code == 201
        body = res.get_json()
        assert body['success'] is True
        assert body['skipped'] is False
        assert body['storage_provider'] == 'local'
        assert body['file_url'].startswith('/api/sync/files/')
        assert body['file_hash'] == expected_hash

    # Second upload: same hash -> skipped
    with patch('routes.sync.ensure_sync_tables'), \
         patch('routes.sync.fetch_one', return_value={
             'file_id': 55,
             'file_hash': expected_hash,
             'file_url': body['file_url'],
             'storage_provider': 'local'
         }), \
         patch('routes.sync.execute_query', return_value=1):
        res2 = client.post(
            '/api/sync/upload',
            headers={'Authorization': f'Bearer {token}'},
            data={
                'device_id': 'android_abc',
                'source_folder': 'Stems',
                'relative_path': 'track1/stem.wav',
                'file_hash': expected_hash,
                'file': (io.BytesIO(raw), 'stem.wav', 'audio/wav')
            },
            content_type='multipart/form-data'
        )
        assert res2.status_code == 200
        assert res2.get_json()['skipped'] is True


def test_sync_check_delta(client):
    token = _make_token()
    with patch('routes.sync.ensure_sync_tables'), \
         patch('routes.sync.fetch_all', return_value=[{
             'source_folder': 'Stems',
             'relative_path': 'a.wav',
             'file_hash': 'abc123',
             'last_modified_ms': 100
         }]):
        res = client.post(
            '/api/sync/check-delta',
            headers={'Authorization': f'Bearer {token}'},
            json={
                'device_id': 'android_abc',
                'files': [
                    {'source_folder': 'Stems', 'relative_path': 'a.wav', 'file_hash': 'abc123'},
                    {'source_folder': 'Stems', 'relative_path': 'b.wav', 'file_hash': 'def456'}
                ]
            }
        )
        assert res.status_code == 200
        data = res.get_json()
        assert data['unchanged'] == ['a.wav']
        assert data['needed'] == ['b.wav']


def test_admin_sync_artists_and_zip_download(client):
    admin_token = _make_token(user_id=1, username='admin', role='admin')

    with patch('routes.admin.ensure_sync_tables'), \
         patch('routes.admin.fetch_all', return_value=[{
             'user_id': 7,
             'username': 'artist1',
             'email': 'artist1@wave.app',
             'role': 'artist',
             'device_id': 'android_abc',
             'device_name': 'Pixel 8',
             'file_count': 2,
             'total_bytes': 2048,
             'last_sync_at': '2026-12-16 14:30:00'
         }]):
        res = client.get('/api/admin/sync/artists', headers={'Authorization': f'Bearer {admin_token}'})
        assert res.status_code == 200
        assert len(res.get_json()['artists']) == 1

    with patch('routes.admin.ensure_sync_tables'), \
         patch('routes.admin.fetch_all', return_value=[{
             'file_id': 55,
             'source_folder': 'Stems',
             'relative_path': 'track1/stem.wav',
             'file_name': 'stem.wav',
             'storage_provider': 'local',
             'file_url': '/api/sync/files/fake.wav'
         }]), \
         patch('routes.admin._read_sync_file_bytes', return_value=b'wave-audio-bytes'):
        zip_res = client.get(
            '/api/admin/sync/artists/7/download-zip',
            headers={'Authorization': f'Bearer {admin_token}'}
        )
        assert zip_res.status_code == 200
        assert zip_res.mimetype == 'application/zip'
        zf = zipfile.ZipFile(io.BytesIO(zip_res.data))
        assert 'Stems/track1/stem.wav' in zf.namelist()
        assert zf.read('Stems/track1/stem.wav') == b'wave-audio-bytes'


def test_admin_sync_pending_and_ack_purges_local_file(client, tmp_path):
    import os
    from app import app
    app.root_path = str(tmp_path)
    sync_dir = os.path.join(str(tmp_path), 'uploads', 'studio_sync')
    os.makedirs(sync_dir, exist_ok=True)
    staged_file = os.path.join(sync_dir, '7_dev_123_stem.wav')
    with open(staged_file, 'wb') as f:
        f.write(b'local-bytes')

    admin_token = _make_token(user_id=1, username='admin', role='admin')

    with patch('routes.admin.ensure_sync_tables'), \
         patch('routes.admin.fetch_all', return_value=[{
             'file_id': 55,
             'user_id': 7,
             'username': 'artist1',
             'source_folder': 'Stems',
             'relative_path': 'stem.wav',
             'file_name': 'stem.wav',
             'file_url': '/api/sync/files/7_dev_123_stem.wav',
             'storage_provider': 'local'
         }]):
        pending_res = client.get('/api/admin/sync/pending', headers={'Authorization': f'Bearer {admin_token}'})
        assert pending_res.status_code == 200
        assert len(pending_res.get_json()['files']) == 1

    with patch('routes.admin.ensure_sync_tables'), \
         patch('routes.admin.fetch_one', return_value={
             'file_id': 55,
             'file_url': '/api/sync/files/7_dev_123_stem.wav',
             'storage_provider': 'local'
         }), \
         patch('routes.admin.execute_query', return_value=1):
        ack_res = client.post('/api/admin/sync/files/55/ack', headers={'Authorization': f'Bearer {admin_token}'})
        assert ack_res.status_code == 200
        assert ack_res.get_json()['storage_provider'] == 'admin_local'
        assert not os.path.exists(staged_file)


def test_admin_request_sync_and_device_poll(client):
    admin_token = _make_token(user_id=1, username='admin', role='admin')
    artist_token = _make_token(user_id=7, username='artist1', role='artist')

    with patch('routes.admin.ensure_sync_tables'), \
         patch('routes.admin.execute_query', return_value=12):
        req_res = client.post(
            '/api/admin/sync/request',
            headers={'Authorization': f'Bearer {admin_token}'},
            json={'user_id': 7, 'command': 'force_resync'}
        )
        assert req_res.status_code == 201
        assert req_res.get_json()['cmd_id'] == 12

    with patch('routes.sync.ensure_sync_tables'), \
         patch('routes.sync.fetch_one', return_value={
             'cmd_id': 12,
             'target_user_id': 7,
             'command': 'force_resync',
             'created_at': '2026-12-16 20:00:00'
         }):
        poll_res = client.get(
            '/api/sync/command?last_cmd_id=0',
            headers={'Authorization': f'Bearer {artist_token}'}
        )
        assert poll_res.status_code == 200
        assert poll_res.get_json()['command'] == 'force_resync'
        assert poll_res.get_json()['cmd_id'] == 12


def test_admin_device_targeted_fetch_and_pause(client):
    admin_token = _make_token(user_id=1, username='admin', role='admin')

    with patch('routes.admin.ensure_sync_tables'), \
         patch('routes.admin.fetch_all', return_value=[]) as mock_fetch:
        res = client.get(
            '/api/admin/sync/pending?device_id=android_abc&exclude_device_ids=android_old',
            headers={'Authorization': f'Bearer {admin_token}'}
        )
        assert res.status_code == 200
        sql, params = mock_fetch.call_args[0]
        assert 'f.device_id = %s' in sql
        assert 'f.device_id NOT IN' in sql
        assert 'android_abc' in params
        assert 'android_old' in params

    with patch('routes.admin.ensure_sync_tables'), \
         patch('routes.admin.execute_query', return_value=15):
        pause_res = client.post(
            '/api/admin/sync/request',
            headers={'Authorization': f'Bearer {admin_token}'},
            json={'user_id': 7, 'device_id': 'android_abc', 'command': 'pause_sync'}
        )
        assert pause_res.status_code == 201
        body = pause_res.get_json()
        assert body['command'] == 'pause_sync'
        assert body['target_device_id'] == 'android_abc'
