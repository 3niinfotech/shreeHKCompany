#!/usr/bin/env python3
"""
ShreeHK ERP Production Deployment Helper.

Reads configuration from `.env.deploy` in the repository root (see `deploy.env.example`)
and deploys backend (SSH tar stream + restart) and/or frontend (Vite build + parallel FTP
upload + CloudPanel Varnish cache purge).
"""

import argparse
import ftplib
import hashlib
import io
import os
import re
import subprocess
import sys
import tarfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "ShreeHK_BackEnd"
FRONTEND_DIR = ROOT_DIR / "ShreeHK_FrontEnd"
DIST_DIR = FRONTEND_DIR / "dist"
DEPLOY_ENV_PATH = ROOT_DIR / ".env.deploy"

BACKEND_SKIP_DIRS = {
    "node_modules",
    ".git",
    "_dev_only",
    "tests",
    "test",
    "docs",
    "scratch",
    "uploads",
}
BACKEND_SKIP_FILES = {"env", ".env", ".gitignore", "README.md", "package-lock.json"}


def load_deploy_env() -> dict:
    """Load deployment settings from `.env.deploy` and environment variables."""
    cfg = {
        "DEPLOY_HOST": "65.1.226.166",
        "DEPLOY_BRANCH": "Dev",
        "DEPLOY_SSH_USER": "shreehk-crmapi-ssh",
        "DEPLOY_SSH_KEY": r"%USERPROFILE%\.ssh\shreehk_crm",
        "DEPLOY_BACKEND_DIR": "/home/shreehk-crmapi/htdocs/crmapi.shreehk.com",
        "DEPLOY_API_URL": "https://crmapi.shreehk.com",
        "DEPLOY_FTP_USER": "crm-ftp",
        "DEPLOY_FTP_PASS": "",
        "DEPLOY_FTP_WORKERS": "3",
        "DEPLOY_FRONTEND_URL": "https://crm.shreehk.com",
    }

    if DEPLOY_ENV_PATH.is_file():
        for raw_line in DEPLOY_ENV_PATH.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key:
                cfg[key] = val

    for key in list(cfg.keys()):
        if os.environ.get(key):
            cfg[key] = os.environ[key]

    cfg["DEPLOY_SSH_KEY"] = os.path.expandvars(cfg["DEPLOY_SSH_KEY"])
    return cfg


def log_step(msg: str) -> None:
    print(f"\n==> {msg}", flush=True)


def run_ssh(cfg: dict, remote_cmd: str, input_bytes: bytes = None, capture: bool = False):
    """Execute a command over SSH using the configured key."""
    ssh_key = cfg["DEPLOY_SSH_KEY"]
    if not Path(ssh_key).is_file():
        raise RuntimeError(f"SSH key not found: {ssh_key}")

    cmd = [
        "ssh",
        "-i",
        ssh_key,
        "-o",
        "StrictHostKeyChecking=no",
        f"{cfg['DEPLOY_SSH_USER']}@{cfg['DEPLOY_HOST']}",
        remote_cmd,
    ]
    return subprocess.run(
        cmd,
        input=input_bytes,
        check=True,
        text=False if input_bytes is not None else True,
        capture_output=capture,
    )


def http_get_text(url: str, headers: dict = None) -> tuple[int, str]:
    """Fetch URL using a non-Python User-Agent so Cloudflare does not reject the request."""
    req_headers = {"User-Agent": "curl/8.5.0", "Accept": "*/*"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.status, resp.read().decode("utf-8", errors="replace")


def pull_latest(cfg: dict) -> None:
    """Fast-forward local repository from the configured branch."""
    branch = cfg["DEPLOY_BRANCH"]
    log_step(f"Pulling latest commits from origin/{branch}")
    subprocess.run(["git", "pull", "origin", branch], cwd=str(ROOT_DIR), check=True)


def build_backend_tarball() -> tuple[bytes, int, str]:
    """Archive ShreeHK_BackEnd runtime source files into an in-memory .tar.gz."""
    buf = io.BytesIO()
    file_count = 0

    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for root, dirs, files in os.walk(BACKEND_DIR):
            dirs[:] = sorted(d for d in dirs if d not in BACKEND_SKIP_DIRS and not d.startswith("."))
            for fname in sorted(files):
                if fname.startswith(".") or fname in BACKEND_SKIP_FILES:
                    continue
                if fname.startswith("_diag") and fname.endswith(".js"):
                    continue
                full_path = Path(root) / fname
                rel_path = full_path.relative_to(BACKEND_DIR).as_posix()
                tar.add(str(full_path), arcname=rel_path)
                file_count += 1

    pkg_hash = hashlib.md5((BACKEND_DIR / "package.json").read_bytes()).hexdigest()
    return buf.getvalue(), file_count, pkg_hash


def deploy_backend(cfg: dict, install_deps: bool = False) -> None:
    """Sync backend code over a single SSH tar stream, restart Node API, and verify /health."""
    start = time.time()
    remote_dir = cfg["DEPLOY_BACKEND_DIR"]

    log_step("Checking remote package.json and packaging ShreeHK_BackEnd")
    res = run_ssh(cfg, f"md5sum {remote_dir}/package.json 2>/dev/null || true", capture=True)
    remote_pkg_hash = (res.stdout.strip().split() or [""])[0]

    tar_bytes, file_count, local_pkg_hash = build_backend_tarball()
    need_npm = install_deps or (remote_pkg_hash != local_pkg_hash)
    print(f"Packaged {file_count} backend files ({len(tar_bytes) / 1024:.1f} KB)")

    log_step(f"Uploading backend archive to {cfg['DEPLOY_HOST']}:{remote_dir}")
    run_ssh(
        cfg,
        f"tar --no-same-owner --no-same-permissions -xzf - -C {remote_dir}",
        input_bytes=tar_bytes,
    )

    if need_npm:
        log_step("package.json changed — installing production dependencies on server")
        run_ssh(
            cfg,
            f"export PATH=/home/shreehk-crmapi/.nvm/versions/node/v22.23.5/bin:$PATH && cd {remote_dir} && npm install --omit=dev",
        )

    log_step("Restarting Node.js API process via crmapi-runner.sh")
    restart_cmd = (
        'PIDS=$(pgrep -u "$USER" -f "[n]ode index.js" || true); '
        'if [ -n "$PIDS" ]; then kill $PIDS; fi; '
        "sleep 6; "
        'NEW_PID=$(pgrep -u "$USER" -f "[n]ode index.js" | head -n 1 || true); '
        'if [ -z "$NEW_PID" ]; then echo "ERROR: API failed to respawn"; tail -n 25 ~/.cache/crmapi.log; exit 1; fi; '
        'echo "Running PID: $NEW_PID"'
    )
    run_ssh(cfg, restart_cmd)

    health_url = f"{cfg['DEPLOY_API_URL'].rstrip('/')}/health"
    log_step(f"Verifying backend health: {health_url}")
    status, body = http_get_text(health_url)
    print(f"HTTP {status} {body.strip()}")
    if status != 200:
        raise RuntimeError(f"Unexpected health status: {status}")

    print(f"Backend deployed successfully in {time.time() - start:.1f}s")


def _ftp_connect(cfg: dict) -> ftplib.FTP:
    ftp = ftplib.FTP(cfg["DEPLOY_HOST"], timeout=30)
    ftp.login(cfg["DEPLOY_FTP_USER"], cfg["DEPLOY_FTP_PASS"])
    return ftp


def _ensure_remote_dirs(ftp: ftplib.FTP, rel_dirs: list[str]) -> None:
    ftp.cwd("/")
    for rel_dir in sorted(set(rel_dirs)):
        if rel_dir in ("", "."):
            continue
        curr = ""
        for part in rel_dir.replace("\\", "/").split("/"):
            if not part:
                continue
            curr = f"{curr}/{part}" if curr else part
            try:
                ftp.cwd(curr)
            except ftplib.error_perm:
                ftp.mkd(curr)
                ftp.cwd(curr)
        ftp.cwd("/")


def _upload_ftp_chunk(cfg: dict, items: list[tuple[Path, str]]) -> tuple[int, int]:
    """Upload a batch of (local_path, remote_dir) items over one FTP session with retries."""
    uploaded_files = 0
    uploaded_bytes = 0
    ftp = _ftp_connect(cfg)
    current_dir = None

    try:
        for local_path, remote_dir in items:
            for attempt in range(1, 4):
                try:
                    if current_dir != remote_dir:
                        ftp.cwd(remote_dir)
                        current_dir = remote_dir
                    with open(local_path, "rb") as fp:
                        ftp.storbinary(f"STOR {local_path.name}", fp)
                    uploaded_files += 1
                    uploaded_bytes += local_path.stat().st_size
                    break
                except Exception as exc:
                    if attempt == 3:
                        raise RuntimeError(f"Failed uploading {local_path.name}: {exc}") from exc
                    try:
                        ftp.quit()
                    except Exception:
                        pass
                    time.sleep(attempt)
                    ftp = _ftp_connect(cfg)
                    current_dir = None
    finally:
        try:
            ftp.quit()
        except Exception:
            pass

    return uploaded_files, uploaded_bytes


def deploy_frontend(cfg: dict, skip_build: bool = False) -> None:
    """Build Vite production bundle, upload via parallel FTP, purge Varnish, and verify."""
    if not cfg["DEPLOY_FTP_PASS"]:
        raise RuntimeError("DEPLOY_FTP_PASS is empty. Configure it in .env.deploy.")

    start = time.time()
    if not skip_build:
        log_step("Building ShreeHK_FrontEnd production bundle (npm run build)")
        subprocess.run("npm run build", cwd=str(FRONTEND_DIR), shell=True, check=True)

    if not DIST_DIR.is_dir() or not (DIST_DIR / "index.html").is_file():
        raise RuntimeError(f"Frontend build output not found in {DIST_DIR}")

    asset_items: list[tuple[Path, str]] = []
    root_items: list[tuple[Path, str]] = []
    rel_dirs: list[str] = []

    for root, _, files in os.walk(DIST_DIR):
        rel_dir = Path(root).relative_to(DIST_DIR).as_posix()
        remote_dir = "/" if rel_dir == "." else f"/{rel_dir}"
        if rel_dir != ".":
            rel_dirs.append(rel_dir)
        for fname in sorted(files):
            item = (Path(root) / fname, remote_dir)
            if rel_dir == ".":
                root_items.append(item)
            else:
                asset_items.append(item)

    total_files = len(asset_items) + len(root_items)
    workers = max(1, min(6, int(cfg.get("DEPLOY_FTP_WORKERS") or 3)))

    log_step(f"Uploading {total_files} frontend files to {cfg['DEPLOY_HOST']} (FTP workers={workers})")
    ftp = _ftp_connect(cfg)
    try:
        _ensure_remote_dirs(ftp, rel_dirs)
    finally:
        try:
            ftp.quit()
        except Exception:
            pass

    uploaded_count = 0
    uploaded_bytes = 0

    # Upload hashed assets before root index.html so live references never point to missing chunks.
    buckets = [asset_items[i::workers] for i in range(workers)]
    buckets = [b for b in buckets if b]
    with ThreadPoolExecutor(max_workers=len(buckets) or 1) as pool:
        futures = [pool.submit(_upload_ftp_chunk, cfg, bucket) for bucket in buckets]
        for fut in as_completed(futures):
            cnt, size = fut.result()
            uploaded_count += cnt
            uploaded_bytes += size

    cnt, size = _upload_ftp_chunk(cfg, root_items)
    uploaded_count += cnt
    uploaded_bytes += size
    print(f"Uploaded {uploaded_count} files ({uploaded_bytes / (1024 * 1024):.2f} MB)")

    log_step("Purging Varnish cache on server")
    run_ssh(cfg, "sudo /usr/bin/clpctlWrapper varnish-cache:purge --purge=all")

    frontend_url = cfg["DEPLOY_FRONTEND_URL"].rstrip("/")
    local_html = (DIST_DIR / "index.html").read_text(encoding="utf-8", errors="replace")
    match = re.search(r'/assets/(index-[A-Za-z0-9_-]+\.js)', local_html)
    expected_entry = match.group(1) if match else ""

    log_step(f"Verifying live frontend: {frontend_url}")
    status, live_html = http_get_text(frontend_url, headers={"Cache-Control": "no-cache"})
    print(f"HTTP {status} ({frontend_url})")
    if expected_entry and expected_entry not in live_html:
        raise RuntimeError(f"Live HTML does not reference built bundle {expected_entry}")
    if expected_entry:
        print(f"Verified live entry bundle: /assets/{expected_entry}")

    print(f"Frontend deployed successfully in {time.time() - start:.1f}s")


def main() -> int:
    parser = argparse.ArgumentParser(description="Deploy ShreeHK ERP backend and/or frontend.")
    parser.add_argument(
        "target",
        choices=["all", "backend", "frontend", "pull"],
        help="Deployment target ('pull' runs git pull before deploying both).",
    )
    parser.add_argument("--pull", action="store_true", help="Pull latest Dev commits before deploying.")
    parser.add_argument("--skip-build", action="store_true", help="Upload existing dist/ without rebuilding.")
    parser.add_argument("--npm", action="store_true", help="Force npm install --omit=dev on backend.")
    args = parser.parse_args()

    cfg = load_deploy_env()
    do_pull = args.pull or args.target == "pull"
    do_backend = args.target in ("all", "backend", "pull")
    do_frontend = args.target in ("all", "frontend", "pull")

    overall_start = time.time()
    if do_pull:
        pull_latest(cfg)
    if do_backend:
        deploy_backend(cfg, install_deps=args.npm)
    if do_frontend:
        deploy_frontend(cfg, skip_build=args.skip_build)

    print(f"\n=== Deployment completed in {time.time() - overall_start:.1f}s ===")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"\n[DEPLOY FAILED] {exc}", file=sys.stderr)
        sys.exit(1)
