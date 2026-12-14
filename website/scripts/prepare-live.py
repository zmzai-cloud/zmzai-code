"""Prepare the deployment copy using the latest public stable GitHub release."""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = 'zmzai-cloud/zmzai-code'


def metadata(release):
    tag = release['tag_name']
    match = re.fullmatch(r'zmzai-code-v(\d+\.\d+\.\d+)', tag)
    if not match or release['draft'] or release['prerelease']:
        raise ValueError('未找到可用的 ZMZAI Code 正式版')
    version = match[1]
    name = f'ZMZAI-Code-{version}-macOS-arm64.zip'
    url = f'https://github.com/{REPO}/releases/download/{tag}/{name}'
    asset = next((a for a in release['assets'] if a['browser_download_url'] == url), None)
    if not asset or asset['state'] != 'uploaded' or not re.fullmatch(r'sha256:[0-9a-f]{64}', asset.get('digest') or ''):
        raise ValueError('缺少已上传的 macOS 安装包或 SHA-256 校验值')
    notes = (release.get('body') or '').split('SHA-256')[0].splitlines()
    summary = ' '.join(line.strip('- *') for line in notes if not line.startswith('#')).strip()
    return dict(version=version, size=asset['size'], sha256=asset['digest'][7:],
                release_date=release['published_at'][:10], release_note=summary or release['name'] or tag)


def main():
    path = ROOT / 'release.json'
    data = json.loads(path.read_text())
    result = subprocess.check_output(['gh', 'api', f'repos/{REPO}/releases/latest'],
                                     text=True) if has_stable_release() else None
    if result:
        data.update(metadata(json.loads(result)))
    else:
        data.update(version='', size=0, sha256='', release_date='', release_note='')
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    subprocess.run([sys.executable, str(ROOT / 'scripts/sync-version.py')], check=True)
    subprocess.run([sys.executable, str(ROOT / 'scripts/check-release.py'), '--live'], check=True)


def has_stable_release():
    tags = subprocess.check_output(['gh', 'api', '--paginate', f'repos/{REPO}/releases?per_page=100',
                                    '--jq', '.[] | select(.draft == false and .prerelease == false) | .tag_name'],
                                   text=True)
    return bool(tags.strip())


if __name__ == '__main__':
    main()
