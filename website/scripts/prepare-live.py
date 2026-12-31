"""Prepare the deployment copy using the latest public stable GitHub release."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = 'zmzai-cloud/zmzai-code'


def metadata(release):
    tag = release['tag_name']
    match = re.fullmatch(r'zmzai-code-v(\d+\.\d+\.\d+)', tag)
    if not match or release['draft'] or release['prerelease']:
        raise ValueError('未找到可用的 ZMZAI Code 正式版')
    version = match[1]
    result = dict(version=version)
    for platform, prefix in [('macOS-arm64.zip', ''), ('Windows-x64.zip', 'win_'),
                             ('Windows-x64-Setup.exe', 'win_setup_')]:
        name = f'ZMZAI-Code-{version}-{platform}'
        url = f'https://github.com/{REPO}/releases/download/{tag}/{name}'
        asset = next((a for a in release['assets'] if a['browser_download_url'] == url), None)
        if asset is None and prefix == 'win_setup_':
            continue  # Older releases only carry the portable ZIP.
        if not asset or asset['state'] != 'uploaded' or not re.fullmatch(r'sha256:[0-9a-f]{64}', asset.get('digest') or ''):
            raise ValueError(f'缺少已上传的 {platform} 安装包或 SHA-256 校验值')
        result[prefix+'size'] = asset['size']
        result[prefix+'sha256'] = asset['digest'][7:]
    return result


def main():
    path = ROOT / 'release.json'
    tag = subprocess.check_output([str(ROOT.parent / 'scripts/latest.sh')], text=True).strip()
    if tag:
        release = json.loads(subprocess.check_output(['gh', 'api', f'repos/{REPO}/releases/latest']))
        expected = metadata(release)
        with tempfile.TemporaryDirectory() as staging:
            manifest = Path(staging) / 'zmzai-code.json'
            subprocess.run(['gh', 'release', 'download', tag, '--repo', REPO,
                            '--pattern', manifest.name, '--dir', staging], check=True)
            subprocess.run(['node', 'scripts/release.mjs', 'site', tag, str(manifest)],
                           cwd=ROOT.parent, check=True)
        data = json.loads(path.read_text())
        if (any(data.get(key) != value for key, value in expected.items())
                or any(key in data and key not in expected for key in ('win_setup_size', 'win_setup_sha256'))):
            raise ValueError('GitHub 附件与签名清单不符，停止部署')
    else:
        data = json.loads(path.read_text())
        data.update(version='', size=0, sha256='', release_date='', release_note='')
        for key in ('win_size', 'win_sha256', 'win_setup_size', 'win_setup_sha256'):
            data.pop(key, None)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    subprocess.run([sys.executable, str(ROOT / 'scripts/sync-version.py')], check=True)
    subprocess.run([sys.executable, str(ROOT / 'scripts/check-release.py'), '--live'], check=True)


if __name__ == '__main__':
    main()
