import io
from unittest.mock import patch
import jwt


def test_receive_json_data(client):
    with patch('routes.submissions.ensure_user_data_table'), \
         patch('routes.submissions.execute_query', return_value=101):
        res = client.post('/api/data', json={
            'category': 'preferences',
            'title': 'Custom JSON',
            'payload': {'theme': 'midnight', 'eq': [1, 2, 3]}
        })
        assert res.status_code == 201
        body = res.get_json()
        assert body['success'] is True
        assert body['record_ids'] == [101]


def test_receive_text_data(client):
    with patch('routes.submissions.ensure_user_data_table'), \
         patch('routes.submissions.execute_query', return_value=102):
        res = client.post(
            '/api/data?category=notes&title=TestNote',
            data='hello wave plain text payload',
            content_type='text/plain'
        )
        assert res.status_code == 201
        assert res.get_json()['record_ids'] == [102]


def test_receive_multipart_file_data(client):
    with patch('routes.submissions.ensure_user_data_table'), \
         patch('routes.submissions.upload_file_to_supabase', return_value='https://cdn.example/user_data/test.png'), \
         patch('routes.submissions.execute_query', return_value=103):
        res = client.post(
            '/api/data',
            data={
                'category': 'uploads',
                'title': 'Sample Image',
                'files': (io.BytesIO(b'\x89PNG\r\n\x1a\nfake'), 'photo.png', 'image/png')
            },
            content_type='multipart/form-data'
        )
        assert res.status_code == 201
        assert res.get_json()['record_ids'] == [103]


def test_admin_get_received_data_paginated(client):
    from app import app
    admin_token = jwt.encode({
        'user_id': 1,
        'username': 'admin',
        'role': 'admin'
    }, app.config['SECRET_KEY'], algorithm='HS256')

    with patch('routes.admin.ensure_user_data_table'), \
         patch('routes.admin.fetch_one', return_value={'total': 1}), \
         patch('routes.admin.fetch_all', side_effect=[
             [{
                 'record_id': 103,
                 'user_id': 5,
                 'data_type': 'image',
                 'category': 'uploads',
                 'title': 'Sample Image',
                 'json_payload': '{"w":100}',
                 'file_name': 'photo.png',
                 'file_size': 1234,
                 'file_url': 'https://cdn.example/photo.png',
                 'storage_provider': 'supabase',
                 'created_at': '2026-12-16 13:05:00'
             }],
             [{'data_type': 'image', 'count': 1, 'total_bytes': 1234}]
         ]):
        res = client.get('/api/admin/data?page=1&limit=20&data_type=image', headers={
            'Authorization': f'Bearer {admin_token}'
        })
        assert res.status_code == 200
        body = res.get_json()
        assert body['total'] == 1
        assert body['records'][0]['json_parsed'] == {'w': 100}
        assert body['type_counts'][0]['data_type'] == 'image'
