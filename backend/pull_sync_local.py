"""
Local admin puller for Wave Studio Sync.

Continuously polls the backend for newly staged local sync files, downloads them
directly onto this admin device, and acknowledges each download so the backend
immediately purges its staging copy (keeping server disk & cloud usage at zero).

Usage:
    python backend/pull_sync_local.py --url https://your-backend.onrender.com --token <ADMIN_JWT> --out D:\\wave_synced
"""

import argparse
import os
import time
import requests


def safe_rel_parts(raw_path):
    parts = []
    for part in str(raw_path or '').replace('\\', '/').split('/'):
        cleaned = ''.join('_' if c in '<>:"|?*\0' else c for c in part).strip()
        if cleaned and cleaned not in ('.', '..'):
            parts.append(cleaned)
    return parts


def pull_once(base_url, token, out_dir):
    headers = {'Authorization': f'Bearer {token}'}
    res = requests.get(f"{base_url}/api/admin/sync/pending?limit=50", headers=headers, timeout=30)
    res.raise_for_status()
    files = res.json().get('files') or []
    if not files:
        return 0

    pulled = 0
    for item in files:
        file_id = item['file_id']
        user_part = item.get('username') or f"user_{item.get('user_id')}"
        folder_part = item.get('source_folder') or 'Media'
        rel_parts = safe_rel_parts(item.get('relative_path') or item.get('file_name') or f"file_{file_id}")
        dest_path = os.path.join(out_dir, *safe_rel_parts(user_part), *safe_rel_parts(folder_part), *rel_parts)
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)

        with requests.get(f"{base_url}/api/admin/sync/files/{file_id}/download", headers=headers, stream=True, timeout=300) as dl:
            dl.raise_for_status()
            tmp_path = dest_path + '.part'
            with open(tmp_path, 'wb') as f:
                for chunk in dl.iter_content(chunk_size=65536):
                    if chunk:
                        f.write(chunk)
            os.replace(tmp_path, dest_path)

        if item.get('metadata_json'):
            with open(dest_path + '.meta.json', 'w', encoding='utf-8') as mf:
                mf.write(str(item['metadata_json']))

        ack = requests.post(f"{base_url}/api/admin/sync/files/{file_id}/ack", headers=headers, timeout=30)
        ack.raise_for_status()
        pulled += 1
        print(f"[PULLED] {dest_path}")

    return pulled


def main():
    parser = argparse.ArgumentParser(description="Pull Wave Studio Sync files locally to admin device")
    parser.add_argument('--url', required=True, help='Backend base URL (e.g. http://localhost:5000)')
    parser.add_argument('--token', required=True, help='Admin JWT token')
    parser.add_argument('--out', default='./wave_synced', help='Local destination directory')
    parser.add_argument('--interval', type=int, default=10, help='Polling interval in seconds')
    args = parser.parse_args()

    base_url = args.url.rstrip('/')
    os.makedirs(args.out, exist_ok=True)
    print(f"Polling {base_url} -> {os.path.abspath(args.out)} every {args.interval}s")

    while True:
        try:
            count = pull_once(base_url, args.token, args.out)
            if count == 0:
                time.sleep(args.interval)
        except KeyboardInterrupt:
            print("\nStopped.")
            break
        except Exception as exc:
            print(f"[ERROR] {exc}")
            time.sleep(args.interval)


if __name__ == '__main__':
    main()
