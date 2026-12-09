export interface RemotePlayer {
  id: string;
  name: string;
  character: string;
  x: number;
  y: number;
  z: number;
  lat: number;
  lng: number;
  rotY: number;
  anim: string;
  targetX: number;
  targetY: number;
  targetZ: number;
  targetLat: number;
  targetLng: number;
  targetRotY: number;
  lastUpdate: number;
}

export class MultiplayerClient {
  ws: WebSocket | null = null;
  roomId: string = '';
  username: string = 'Explorer';
  clientId: string = Math.random().toString(36).substring(2, 9);
  character: string = 'human';
  players = new Map<string, RemotePlayer>();
  isConnected = false;
  onPlayersChanged?: (players: RemotePlayer[]) => void;

  connect(roomId: string, username: string, character: string) {
    this.roomId = roomId.trim() || 'default-room';
    this.username = username.trim() || 'Explorer';
    this.character = character;

    const connectUrl = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;

    const attemptConnect = (url: string, fallbackUrl?: string) => {
      try {
        this.ws = new WebSocket(url);
        this.ws.onopen = () => {
          this.isConnected = true;
          this.send({
            type: 'join',
            room: this.roomId,
            id: this.clientId,
            name: this.username,
            character: this.character,
            x: 0,
            y: 0,
            z: 0,
            lat: 0,
            lng: 0,
            rotY: 0,
            anim: 'idle',
          });
        };

        this.ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (!data || data.room !== this.roomId || data.id === this.clientId) {
              return;
            }

            if (data.type === 'state' || data.type === 'join') {
              let p = this.players.get(data.id);
              if (!p) {
                p = {
                  id: data.id,
                  name: data.name || 'Explorer',
                  character: data.character || 'human',
                  x: data.x || 0,
                  y: data.y || 0,
                  z: data.z || 0,
                  lat: data.lat || 0,
                  lng: data.lng || 0,
                  rotY: data.rotY || 0,
                  anim: data.anim || 'idle',
                  targetX: data.x || 0,
                  targetY: data.y || 0,
                  targetZ: data.z || 0,
                  targetLat: data.lat || 0,
                  targetLng: data.lng || 0,
                  targetRotY: data.rotY || 0,
                  lastUpdate: Date.now(),
                };
                this.players.set(data.id, p);
              } else {
                p.name = data.name || p.name;
                p.character = data.character || p.character;
                p.targetX = data.x ?? p.targetX;
                p.targetY = data.y ?? p.targetY;
                p.targetZ = data.z ?? p.targetZ;
                p.targetLat = data.lat ?? p.targetLat;
                p.targetLng = data.lng ?? p.targetLng;
                p.targetRotY = data.rotY ?? p.targetRotY;
                p.anim = data.anim || p.anim;
                p.lastUpdate = Date.now();
              }
              if (this.onPlayersChanged) {
                this.onPlayersChanged(Array.from(this.players.values()));
              }
            } else if (data.type === 'leave') {
              this.players.delete(data.id);
              if (this.onPlayersChanged) {
                this.onPlayersChanged(Array.from(this.players.values()));
              }
            }
          } catch {
            // ignore parse errors
          }
        };

        this.ws.onerror = () => {
          if (fallbackUrl && this.ws) {
            this.ws.close();
            attemptConnect(fallbackUrl);
          }
        };

        this.ws.onclose = () => {
          this.isConnected = false;
        };
      } catch {
        if (fallbackUrl) {
          attemptConnect(fallbackUrl);
        } else {
          this.isConnected = false;
        }
      }
    };

    attemptConnect(connectUrl, 'wss://signalling.neonflume.com');
  }

  sendState(
    x: number,
    y: number,
    z: number,
    lat: number,
    lng: number,
    rotY: number,
    anim: string,
    character: string,
  ) {
    if (!this.isConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.character = character;
    this.send({
      type: 'state',
      room: this.roomId,
      id: this.clientId,
      name: this.username,
      character: this.character,
      x,
      y,
      z,
      lat,
      lng,
      rotY,
      anim,
      ts: Date.now(),
    });
  }

  private send(obj: any) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  disconnect() {
    if (this.ws) {
      this.send({ type: 'leave', room: this.roomId, id: this.clientId });
      this.ws.close();
      this.ws = null;
    }
    this.isConnected = false;
    this.players.clear();
    if (this.onPlayersChanged) {
      this.onPlayersChanged([]);
    }
  }

  updateInterpolation(dt: number) {
    const now = Date.now();
    let changed = false;
    for (const [id, p] of this.players.entries()) {
      if (now - p.lastUpdate > 10000) {
        this.players.delete(id);
        changed = true;
        continue;
      }
      const alpha = 1 - Math.exp(-14 * dt);
      p.x += (p.targetX - p.x) * alpha;
      p.y += (p.targetY - p.y) * alpha;
      p.z += (p.targetZ - p.z) * alpha;
      p.lat += (p.targetLat - p.lat) * alpha;
      p.lng += (p.targetLng - p.lng) * alpha;
      p.rotY += (p.targetRotY - p.rotY) * alpha;
    }
    if (changed && this.onPlayersChanged) {
      this.onPlayersChanged(Array.from(this.players.values()));
    }
  }
}

export const multiplayerManager = new MultiplayerClient();
