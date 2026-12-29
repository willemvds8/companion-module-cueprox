import {broadcastRequest,type LiveAlert} from './state'
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface Room {
  id: number
  name: string
  color: string | null
}

interface RoomsResponse {
  rooms: Room[]
}

export interface RoomStateCue {
  id: number
  title: string
  duration_ms: number
  timer_mode?: string
  target_deadline_ms?: number | null
  position: number
  type_slug: string | null
  show_id: number | null
  show_name: string | null
}

export interface ApiRoomState {
  room_id: number
  event: { id: number; name: string; is_active: boolean; is_paused: boolean } | null
  session: {
    session_id: number
    show_id: number | null
    active_cue_id: number | null
    timer_started_at: number | null
    timer_paused_at: number | null
    timer_pause_offset_ms: number
    cue_time_adjustment_ms?: number
    is_running: boolean
  } | null
  cue: { current: RoomStateCue | null; next: RoomStateCue | null }
  qa: { qa_open_override: number | null;status?:'open'|'closed'|'no_event' }
  live_alerts?:LiveAlert[]
  broadcast: {
    streaming: boolean
    recording: boolean
    scene: string | null
    source: string | null
    last_seen_at: string | null
    online: boolean
  } | null
}

export interface Show {
  id: number
  name: string
  position: number
  event_id: number
}

interface ShowsResponse {
  shows: Show[]
}

export interface Alert {
  id: number
  text: string
  team_slugs: string[] | 'all'
  type: string
  created_at: string
  is_live: boolean
}

interface AlertsResponse {
  alerts: Alert[]
  live_alert_ids: number[]
}

export interface PingResponse {
  ok: true
  account_id: number
  token_id: number
}

export class CueProxApi {
  constructor(
    private readonly host: string,
    private readonly token: string,
  ) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = `${this.host.replace(/\/$/, '')}${path}`
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    })

    if (!res.ok) {
      let code = 'UNKNOWN'
      let message = res.statusText
      try {
        const body = (await res.json()) as { code?: string; error?: string | { code: string; message: string }; message?: string }
        code = (typeof body.error === 'object' ? body.error.code : body.code) ?? code
        message = (typeof body.error === 'object' ? body.error.message : body.error) ?? body.message ?? message
      } catch {
        // body was not JSON — keep statusText
      }
      throw new ApiError(res.status, code, message)
    }

    return res.json() as Promise<T>
  }

  async ping(): Promise<PingResponse> {
    return this.request<PingResponse>('/api/v1/ping')
  }

  async getRooms(): Promise<Room[]> {
    const data = await this.request<RoomsResponse>('/api/v1/rooms')
    return data.rooms ?? []
  }

  async getRoomState(roomId: number): Promise<ApiRoomState> {
    return this.request<ApiRoomState>(`/api/v1/rooms/${roomId}/state`)
  }

  async nextCue(roomId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/cues/next`, { method: 'POST', body: '{}' })
  }

  async adjustCueTime(roomId: number, deltaMs: number, expected: { sessionId: number; activeCueId: number; timerStartedAt: number }): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/cues/adjust-time`, {
      method: 'POST', body: JSON.stringify({ delta_ms: deltaMs, expected }),
    })
  }

  async previousCue(roomId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/cues/previous`, { method: 'POST', body: '{}' })
  }

  async startSession(roomId: number, showId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/session/start`, {
      method: 'POST',
      body: JSON.stringify({ show_id: showId }),
    })
  }

  async endSession(roomId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/session/end`, { method: 'POST', body: '{}' })
  }

  async pauseSession(roomId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/session/pause`, { method: 'POST', body: '{}' })
  }

  async resumeSession(roomId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/session/resume`, { method: 'POST', body: '{}' })
  }

  async openQa(roomId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/qa/open`, { method: 'POST', body: '{}' })
  }

  async closeQa(roomId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/qa/close`, { method: 'POST', body: '{}' })
  }

  async getShows(roomId: number): Promise<Show[]> {
    const data = await this.request<ShowsResponse>(`/api/v1/rooms/${roomId}/shows`)
    return data.shows ?? []
  }

  async getAlerts(roomId: number): Promise<Alert[]> {
    const data = await this.request<AlertsResponse>(`/api/v1/rooms/${roomId}/alerts`)
    return data.alerts ?? []
  }

  async pushAlert(roomId: number, alertId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/alerts/${alertId}/push`, { method: 'POST', body: '{}' })
  }

  async clearAlert(roomId: number): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/alerts/clear`, { method: 'POST', body: '{}' })
  }

  async updateBroadcastState(
    roomId: number,
    payload: { streaming: boolean; recording: boolean; scene: string | null; source: string },
  ): Promise<{ ok: true }> {
    return this.request(`/api/v1/rooms/${roomId}/integrations/broadcast/state`, {
      method: 'POST',
      body: JSON.stringify(broadcastRequest(payload)),
    })
  }
}
