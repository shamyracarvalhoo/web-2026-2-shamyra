from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile


SOURCE = Path(__file__).resolve().parent
OUTPUT = SOURCE.parent / ".build" / "strands.zip"


def main():
    OUTPUT.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=OUTPUT.parent) as temp:
        package = Path(temp) / "package"
        subprocess.run([
            sys.executable, "-m", "pip", "install", "--only-binary=:all:",
            "--platform", "manylinux2014_x86_64",
            "--platform", "manylinux_2_28_x86_64",
            "--platform", "manylinux_2_34_x86_64",
            "--implementation", "cp", "--python-version", "3.13",
            "--target", str(package), "--no-compile", "--retries", "1",
            "-r", str(SOURCE / "requirements.txt"),
        ], check=True)
        shutil.copyfile(SOURCE / "agente.py", package / "agente.py")
        archive = Path(temp) / OUTPUT.name
        with ZipFile(archive, "w", ZIP_DEFLATED) as zip_file:
            for filename in sorted(package.rglob("*")):
                if filename.is_file():
                    zip_file.write(filename, filename.relative_to(package))
        archive.replace(OUTPUT)
    print(f"Pacote do agente gerado em {OUTPUT}")


if __name__ == "__main__":
    main()
