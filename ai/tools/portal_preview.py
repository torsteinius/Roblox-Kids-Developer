#!/usr/bin/env python3
"""Read-only viewport bridge. No Luau, input simulation, opening, saving or publishing."""
import json
import math
import signal
import sys
import time
from studio_mcp import StudioMCP

ALLOWED = {'Example-A.rbxlx', 'Example-B.rbxlx'}
client = None

def close(*_):
    global client
    if client:
        client.close()
        client = None
    if _:
        raise SystemExit(0)

signal.signal(signal.SIGTERM, close)
try:
    for line in sys.stdin:
        try:
            request = json.loads(line)
            place = request.get('place')
            if place not in ALLOWED:
                raise ValueError('Unconfigured place')
            if client is None:
                client = StudioMCP(timeout=25)
            studios = client.studios(wait_seconds=3)['studios']
            matches = [s for s in studios if s.get('name') == place and s.get('file') == place and not s.get('persistedToCloud')]
            if len(matches) != 1:
                result = {'ok': False, 'reason': 'not_open'}
            else:
                studio = matches[0]
                mode = 'Edit' if studio['mode'] == 'Edit' else 'Client'
                # Read only the camera. Explicitly pass the same pose because this Studio
                # version otherwise sometimes captures an older viewport camera.
                inspected = client.call('inspect_instance', {'studio_id': studio['id'],
                    'datamodel_type': mode, 'path': 'Workspace.Camera'})
                camera = json.loads(next(b['text'] for b in inspected['content'] if b.get('type') == 'text'))
                if camera.get('className') != 'Camera':
                    raise ValueError('Ambiguous camera')
                properties = camera['properties']
                position = [float(x) for x in properties['CFrame.Position'].split(',')]
                rotation = [float(x) for x in properties['CFrame.Rotation'].split(',')]
                if len(position) != 3 or len(rotation) != 9 or not all(math.isfinite(x) for x in position + rotation):
                    raise ValueError('Invalid camera')
                look_at = [position[i] - rotation[i * 3 + 2] * 100 for i in range(3)]
                capture = client.call('screen_capture', {'studio_id': studio['id'], 'datamodel_type': mode,
                    'capture_id': 'FjordlyPreview-' + str(time.time_ns()),
                    'camera_position': position, 'look_at_position': look_at})
                image = next(b for b in capture['content'] if b.get('type') == 'image')
                result = {'ok': True, 'data': image['data'], 'mime': image['mimeType'], 'mode': mode}
        except Exception:
            close()
            result = {'ok': False, 'reason': 'capture_failed'}
        print(json.dumps(result), flush=True)
finally:
    close()
