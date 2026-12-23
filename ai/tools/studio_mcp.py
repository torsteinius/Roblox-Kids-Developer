#!/usr/bin/env python3
"""Small direct stdio MCP diagnostic client; no model/API calls or dependencies.

Commands: list, tools, call TOOL '{"studio_id":"..."}'
Tool arguments must follow the schema returned by `tools` on this Studio version.
"""
import argparse
import json
import queue
import subprocess
import sys
import threading
import time

SERVER = "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP"


class StudioMCP:
    def __init__(self, timeout=45):
        self.timeout = timeout
        self.counter = 0
        self.process = subprocess.Popen(
            [SERVER], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, bufsize=1,
        )
        self.messages = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        try:
            self.initialization = self.request("initialize", {
                "protocolVersion": "2024-11-05", "capabilities": {},
                "clientInfo": {"name": "familyworld-diagnostics", "version": "1.0.0"},
            })
            self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        except Exception:
            self.close()
            raise

    def _read(self):
        for line in self.process.stdout:
            try:
                self.messages.put(json.loads(line))
            except json.JSONDecodeError:
                continue
        self.messages.put(None)

    def send(self, message):
        self.process.stdin.write(json.dumps(message) + "\n")
        self.process.stdin.flush()

    def request(self, method, params):
        self.counter += 1
        request_id = self.counter
        self.send({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params})
        deadline = time.monotonic() + self.timeout
        while True:
            try:
                message = self.messages.get(timeout=max(0.001, deadline - time.monotonic()))
            except queue.Empty as exc:
                raise TimeoutError(f"MCP timed out after {self.timeout}s: {method}") from exc
            if message is None:
                raise RuntimeError("StudioMCP exited before replying")
            if message.get("id") == request_id and ("result" in message or "error" in message):
                if "error" in message:
                    raise RuntimeError(json.dumps(message["error"]))
                return message["result"]
            if message.get("method") == "ping" and "id" in message:
                self.send({"jsonrpc": "2.0", "id": message["id"], "result": {}})
            if time.monotonic() >= deadline:
                raise TimeoutError(f"MCP timed out: {method}")

    def call(self, name, arguments):
        result = self.request("tools/call", {"name": name, "arguments": arguments})
        if result.get("isError"):
            raise RuntimeError(json.dumps(result, ensure_ascii=False))
        return result

    def studios(self, wait_seconds=12):
        """Studio discovery is asynchronous after the stdio process starts."""
        deadline = time.monotonic() + wait_seconds
        while True:
            result = self.call("list_roblox_studios", {})
            data = json.loads(result["content"][0]["text"])
            if data.get("studios") or time.monotonic() >= deadline:
                return data
            time.sleep(0.5)

    def close(self):
        if self.process.poll() is None:
            self.process.stdin.close()
            try:
                self.process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.process.terminate()
                try:
                    self.process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["list", "tools", "call"])
    parser.add_argument("tool", nargs="?")
    parser.add_argument("arguments", nargs="?", default="{}")
    args = parser.parse_args()
    client = StudioMCP()
    try:
        if args.action == "list":
            result = client.studios()
        elif args.action == "tools":
            result = client.request("tools/list", {})
        else:
            if not args.tool:
                parser.error("call requires a tool name")
            result = client.call(args.tool, json.loads(args.arguments))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    finally:
        client.close()


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, TimeoutError, OSError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
