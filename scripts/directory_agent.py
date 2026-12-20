"""Generate and lint the macOS login job without registering it or collecting data."""
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys

from scripts.directory_store import atomic

LABEL = 'local.stepnav.directory'


def definition(root, node, python):
    return dict(Label=LABEL, RunAtLoad=True, StartInterval=900, ProcessType='Background',
                WorkingDirectory=str(root),
                ProgramArguments=[str(node), '--env-file=.env', 'scripts/refresh-directory.mjs', '--due'],
                EnvironmentVariables={'PATH': f'{python.parent}:{node.parent}:/usr/bin:/bin'})


def main():
    root = Path.cwd()
    if sys.platform != 'darwin' or not (root/'scripts/refresh-directory.mjs').is_file():
        raise SystemExit('Run in the StepNav directory on macOS')
    os.umask(0o077)
    target = root/'.run'/(LABEL+'.plist')
    atomic(target, plistlib.dumps(definition(root, Path(shutil.which('node')), Path(shutil.which('python3')))))
    subprocess.run(['/usr/bin/plutil','-lint',str(target)],check=True)
    print('로그인 작업 정의 검사 완료 · 등록 및 수집은 실행하지 않았습니다.')


if __name__ == '__main__':
    main()
