"""Run xtool in WSL using the USB connection owned by Apple Devices on Windows."""
import asyncio
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading


def windows_relay():
    import msvcrt

    for fd in (0, 1):
        msvcrt.setmode(fd, os.O_BINARY)
    with socket.create_connection(("127.0.0.1", 27015), timeout=5) as connection:
        connection.settimeout(None)

        def send_to_phone():
            try:
                while data := os.read(0, 65536):
                    connection.sendall(data)
                connection.shutdown(socket.SHUT_WR)
            except OSError:
                pass  # The client can close its device session at any time.

        threading.Thread(target=send_to_phone, daemon=True).start()
        while data := connection.recv(65536):
            remaining = memoryview(data)
            while remaining:
                remaining = remaining[os.write(1, remaining):]


async def copy_stream(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    finally:
        writer.close()


async def run_xtool(arguments):
    launcher = shutil.which("py.exe")
    if not launcher or not shutil.which("xtool"):
        sys.exit("Run this in Ubuntu with xtool installed and the Windows Python launcher (py.exe) on PATH.")
    script = subprocess.check_output(["wslpath", "-w", str(Path(__file__).resolve())], text=True).strip()

    async def handle_connection(reader, writer):
        relay = await asyncio.create_subprocess_exec(
            launcher, "-3", script, "--relay",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        )
        try:
            await asyncio.gather(copy_stream(reader, relay.stdin), copy_stream(relay.stdout, writer))
        except ConnectionError:
            pass
        finally:
            writer.close()
            if relay.returncode is None:
                try:
                    relay.terminate()
                except ProcessLookupError:
                    pass
            await relay.wait()

    with tempfile.TemporaryDirectory(prefix="kiln-xtool-") as folder:
        path = str(Path(folder) / "usbmuxd")
        server = await asyncio.start_unix_server(handle_connection, path=path)
        async with server:
            env = {**os.environ, "USBMUXD_SOCKET_ADDRESS": "UNIX:" + path}
            xtool = await asyncio.create_subprocess_exec("xtool", *arguments, env=env)
            return await xtool.wait()


if __name__ == "__main__":
    if os.name == "nt" and sys.argv[1:] == ["--relay"]:
        try:
            windows_relay()
        except ConnectionError as error:
            sys.exit(f"Apple Devices connection closed ({error}). Open Apple Devices and reconnect the phone.")
    elif sys.platform == "linux" and sys.argv[1:]:
        sys.exit(asyncio.run(run_xtool(sys.argv[1:])))
    else:
        sys.exit("Usage in Ubuntu: python3 scripts/xtool-apple-devices.py devices --usb --no-wait")
