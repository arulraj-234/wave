"""
Automatic zero-data-loss PC mirror for Kepo Studio Sync.
- Prioritizes Maya first on every poll cycle.
- Saves every file into a fixed local folder you choose + .meta.json sidecars.
- Atomic .part writes + size/SHA-256 verification before marking complete.
- Never calls /ack or deletes from server unless you explicitly set ack_after_save=true.
- Resumes cleanly across PC restarts via <out_dir>/.mirror_state.json.
- Never touches or restarts Render.

Run:
    v2\\api\\venv\\Scripts\\python.exe scripts\\mirror_to_pc.py
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path

import httpx

SCRIPT_DIR = Path(__file__).resolve().parent
CONFIG_PATH = SCRIPT_DIR / "mirror_config.json"
DEFAULT_URL = "https://wave-v7tz.onrender.com"
DEFAULT_OUT = r"D:\KepoMirror"
PRIORITY_USERS = ("maya",)


def log(out_dir: Path | None, msg: str) -> None:
    line = f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] {msg}"
    print(line, flush=True)
    if out_dir:
        try:
            with open(out_dir / "mirror.log", "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except OSError:
            pass


def safe_parts(raw: str) -> list[str]:
    out = []
    for part in str(raw or "").replace("\\", "/").split("/"):
        cleaned = "".join("_" if c in '<>:"|?*\0' else c for c in part).strip()
        if cleaned and cleaned not in (".", ".."):
            out.append(cleaned)
    return out


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def load_or_create_config(setup_only: bool = False) -> dict:
    if CONFIG_PATH.exists() and not setup_only:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)

    print("=== Kepo Automatic PC Mirror Setup ===")
    out_dir = input(f"Fixed mirror folder path [{DEFAULT_OUT}]: ").strip() or DEFAULT_OUT
    users_raw = input("Users to mirror (comma-separated, or * for all; Maya is always first) [Maya]: ").strip() or "Maya"
    interval_raw = input("Poll interval in seconds [30]: ").strip() or "30"
    server_url = input(f"Server URL [{DEFAULT_URL}]: ").strip() or DEFAULT_URL
    print("\nGet your Admin JWT from https://kepo-kappa.vercel.app/admin DevTools Console:")
    print("  copy(localStorage.getItem('kepo_token'))")
    token = input("Paste Admin JWT token: ").strip().strip('"').strip("'")
    if not token:
        print("[ERROR] Token is required.")
        sys.exit(1)

    cfg = {
        "server_url": server_url.rstrip("/"),
        "out_dir": out_dir,
        "users": [u.strip() for u in users_raw.split(",") if u.strip()],
        "interval_sec": max(10, int(interval_raw) if interval_raw.isdigit() else 30),
        "workers": 4,
        "ack_after_save": False,
        "token": token,
    }
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    print(f"[SAVED] {CONFIG_PATH} (gitignored)")
    return cfg


def load_state(out_dir: Path) -> dict:
    p = out_dir / ".mirror_state.json"
    if p.exists():
        try:
            with open(p, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return {"done_ids": {}}


def save_state(out_dir: Path, state: dict) -> None:
    tmp = out_dir / ".mirror_state.json.tmp"
    final = out_dir / ".mirror_state.json"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f)
    os.replace(tmp, final)


def list_user_files(client: httpx.Client, base: str, user_id: str) -> list[dict]:
    items: list[dict] = []
    page = 1
    while True:
        r = client.get(
            f"{base}/api/admin/sync/artists/{user_id}/files",
            params={"page": page, "limit": 200},
            timeout=30.0,
        )
        r.raise_for_status()
        data = r.json()
        batch = data.get("files") or []
        if not batch:
            break
        items.extend(batch)
        if page >= int(data.get("total_pages") or 1):
            break
        page += 1
    return items


def save_metadata_snapshot(user_dir: Path, uname: str, files: list[dict]) -> None:
    user_dir.mkdir(parents=True, exist_ok=True)
    json_path = user_dir / f"{uname}_metadata.json"
    csv_path = user_dir / f"{uname}_metadata.csv"
    with open(json_path, "w", encoding="utf-8") as jf:
        json.dump({"username": uname, "count": len(files), "updated_at": datetime.now().isoformat(), "files": files}, jf, ensure_ascii=False, indent=2)
    cols = ["file_id", "device_id", "device_name", "source_folder", "relative_path", "file_name", "mime_type", "file_size", "file_hash", "storage_provider", "synced_at", "metadata_json"]
    with open(csv_path, "w", encoding="utf-8", newline="") as cf:
        w = csv.writer(cf)
        w.writerow(cols)
        for it in files:
            w.writerow([it.get(c, "") for c in cols])


def mirror_cycle(cfg: dict, state: dict, out_dir: Path) -> None:
    base = cfg["server_url"].rstrip("/")
    headers = {"Authorization": f"Bearer {cfg['token']}"}
    wanted = [u.lower() for u in (cfg.get("users") or ["Maya"])]
    mirror_all = "*" in wanted
    workers = max(1, int(cfg.get("workers") or 4))
    ack_after = bool(cfg.get("ack_after_save", False))

    with httpx.Client(headers=headers, timeout=120.0, follow_redirects=True) as client:
        r = client.get(f"{base}/api/admin/sync/artists", timeout=30.0)
        if r.status_code == 401:
            log(out_dir, "[AUTH] Admin token expired/invalid. Run with --setup to update token.")
            return
        r.raise_for_status()
        artists = r.json().get("artists") or []

        # Deduplicate by user_id and ALWAYS put priority users (Maya) first
        seen_uid: set[str] = set()
        targets: list[dict] = []
        for a in artists:
            uid = str(a.get("user_id") or "")
            uname = str(a.get("username") or "").strip()
            if not uid or uid in seen_uid:
                continue
            if mirror_all or uname.lower() in wanted:
                seen_uid.add(uid)
                targets.append(a)
        targets.sort(key=lambda a: (0 if str(a.get("username") or "").lower() in PRIORITY_USERS else 1, str(a.get("username") or "").lower()))

        if not targets:
            log(out_dir, f"No matching users found for {cfg.get('users')}.")
            return

        done_ids: dict = state.setdefault("done_ids", {})
        lock = threading.Lock()

        for target in targets:
            uid = str(target["user_id"])
            uname = "_".join(safe_parts(target.get("username") or uid[:8])) or "user"
            user_dir = out_dir / uname
            files = list_user_files(client, base, uid)
            save_metadata_snapshot(user_dir, uname, files)

            todo = []
            for item in files:
                fid = str(item.get("file_id"))
                folder_parts = safe_parts(item.get("source_folder") or "Media")
                rel_parts = safe_parts(item.get("relative_path") or item.get("file_name") or f"file_{fid}")
                dest = user_dir.joinpath(*folder_parts, *rel_parts)
                expected = int(item.get("file_size") or 0)
                if dest.exists() and (expected <= 0 or dest.stat().st_size == expected):
                    done_ids[fid] = str(dest)
                    continue
                if str(item.get("storage_provider") or "") in ("server_expired",):
                    continue
                todo.append((item, dest))

            if not todo:
                log(out_dir, f"[{uname}] Up to date ({len(files)} indexed, {len([k for k in files if str(k.get('file_id')) in done_ids])} saved locally).")
                continue

            log(out_dir, f"[{uname}] Mirroring {len(todo)} file(s) -> {user_dir}")
            stats = {"ok": 0, "missing": 0, "err": 0, "bytes": 0}

            def pull_one(pair: tuple[dict, Path]) -> None:
                item, dest = pair
                fid = str(item["file_id"])
                expected_size = int(item.get("file_size") or 0)
                expected_hash = str(item.get("file_hash") or "").strip().lower()
                dest.parent.mkdir(parents=True, exist_ok=True)
                for attempt in range(1, 4):
                    try:
                        with httpx.Client(headers=headers, timeout=180.0, follow_redirects=True) as dc:
                            with dc.stream("GET", f"{base}/api/admin/sync/files/{fid}/download") as dl:
                                if dl.status_code == 404:
                                    with lock:
                                        stats["missing"] += 1
                                    return
                                dl.raise_for_status()
                                tmp = dest.with_suffix(dest.suffix + ".part")
                                written = 0
                                with open(tmp, "wb") as f:
                                    for chunk in dl.iter_bytes(65536):
                                        if chunk:
                                            f.write(chunk)
                                            written += len(chunk)
                                if expected_size > 0 and written != expected_size:
                                    tmp.unlink(missing_ok=True)
                                    raise RuntimeError(f"size mismatch {written} != {expected_size}")
                                if expected_hash and len(expected_hash) == 64:
                                    got = sha256_file(tmp)
                                    if got != expected_hash:
                                        tmp.unlink(missing_ok=True)
                                        raise RuntimeError("sha256 mismatch")
                                os.replace(tmp, dest)
                        if item.get("metadata_json"):
                            with open(str(dest) + ".meta.json", "w", encoding="utf-8") as mf:
                                mf.write(str(item["metadata_json"]))
                        if ack_after:
                            with httpx.Client(headers=headers, timeout=30.0) as ac:
                                ac.post(f"{base}/api/admin/sync/files/{fid}/ack")
                        with lock:
                            done_ids[fid] = str(dest)
                            stats["ok"] += 1
                            stats["bytes"] += written
                            total_done = stats["ok"] + stats["missing"] + stats["err"]
                            if total_done % 25 == 0 or total_done == len(todo):
                                save_state(out_dir, state)
                                log(out_dir, f"[{uname}] {total_done}/{len(todo)} ok={stats['ok']} missing={stats['missing']} err={stats['err']} ({stats['bytes']/(1024*1024):.1f} MB)")
                        return
                    except Exception as exc:
                        if attempt == 3:
                            with lock:
                                stats["err"] += 1
                                log(out_dir, f"[{uname}] ERR {fid} {item.get('file_name')}: {exc}")
                        else:
                            time.sleep(attempt * 2.0)

            with ThreadPoolExecutor(max_workers=workers) as pool:
                futs = [pool.submit(pull_one, pair) for pair in todo]
                for fut in as_completed(futs):
                    fut.result()
            save_state(out_dir, state)
            log(out_dir, f"[{uname}] Cycle done: ok={stats['ok']} missing={stats['missing']} err={stats['err']} ({stats['bytes']/(1024*1024):.1f} MB)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Automatic PC mirror for Kepo Studio Sync")
    parser.add_argument("--setup", action="store_true", help="Create or update mirror_config.json")
    parser.add_argument("--once", action="store_true", help="Run a single mirror pass and exit")
    args = parser.parse_args()

    cfg = load_or_create_config(setup_only=args.setup)
    out_dir = Path(cfg.get("out_dir") or DEFAULT_OUT)
    out_dir.mkdir(parents=True, exist_ok=True)
    state = load_state(out_dir)
    interval = max(10, int(cfg.get("interval_sec") or 30))

    log(out_dir, f"Mirror started: {cfg['server_url']} -> {out_dir} | users={cfg.get('users')} | every {interval}s | ack_after_save={cfg.get('ack_after_save', False)}")
    while True:
        try:
            mirror_cycle(cfg, state, out_dir)
        except KeyboardInterrupt:
            log(out_dir, "Mirror stopped by user.")
            break
        except Exception as exc:
            log(out_dir, f"[ERROR] Cycle failed: {exc}")
        if args.once:
            break
        try:
            time.sleep(interval)
        except KeyboardInterrupt:
            log(out_dir, "Mirror stopped by user.")
            break


if __name__ == "__main__":
    main()
