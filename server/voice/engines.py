"""The web server's side of the speech worker processes: one for synthesis, one for
recognition, one for the speaker's voice, each with a time limit. See voice/worker.py."""
import atexit
import queue
import subprocess
import sys
import threading

from django.conf import settings

from voice.worker import read_message, write_message


class EngineFailed(Exception):
    pass


class Worker:
    def __init__(self, name):
        self.name, self.process, self.replies = name, None, None
        self.lock = threading.Lock()

    def _start(self):
        self.process = subprocess.Popen(
            [sys.executable, "-X", "utf8", "-m", "voice.worker"], cwd=settings.BASE_DIR,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.replies = queue.Queue()
        threading.Thread(target=self._listen, args=(self.process, self.replies), daemon=True).start()

    @staticmethod
    def _listen(process, replies):
        try:
            while (message := read_message(process.stdout)) is not None:
                replies.put(message)
        except (OSError, ValueError):
            pass
        replies.put(None)  # the worker has gone

    def stop(self):
        process, self.process = self.process, None
        if process and process.poll() is None:
            process.kill()
            process.wait(timeout=10)

    def call(self, head, body=b"", timeout=30):
        """(header, bytes). Raises EngineFailed if busy, too slow or dead; a bad worker is replaced."""
        # Requests do not pile up behind a slow one: after the same limit they give up.
        if not self.lock.acquire(timeout=timeout):
            raise EngineFailed("busy")
        try:
            if self.process is None or self.process.poll() is not None:
                self._start()
            try:
                write_message(self.process.stdin, head, body)
                message = self.replies.get(timeout=timeout)
            except queue.Empty:
                self.stop()
                raise EngineFailed("timed out")
            except OSError:
                self.stop()
                raise EngineFailed("crashed")
            if message is None:
                self.stop()
                raise EngineFailed("crashed")
            answer, data = message
            if not answer.get("ok"):
                raise EngineFailed(answer.get("error", "error"))
            return answer, data
        finally:
            self.lock.release()


synthesis, recognition, speaker = Worker("synthesis"), Worker("recognition"), Worker("speaker")


@atexit.register
def _shut_down():
    for worker in (synthesis, recognition, speaker):
        worker.stop()
