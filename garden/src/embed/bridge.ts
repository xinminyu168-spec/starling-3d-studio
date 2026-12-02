// 嵌入桥：两条通道
//  1) window.postMessage（iframe / 支持 postMessage 的 WebView）
//  2) window.KongjingHost（Android addJavascriptInterface 注入的对象，可选）
// 宿主调用游戏：postMessage 或直接调用 window.KongjingGarden.receive(json)。
import { parseCommand, envelope, GameEvent, HostCommand } from './protocol';

interface AndroidHost { postMessage?: (json: string) => void; onGardenEvent?: (json: string) => void }

declare global {
  interface Window {
    KongjingHost?: AndroidHost;
    KongjingGarden?: { receive: (msg: unknown) => void; version: string };
    webkit?: { messageHandlers?: { kongjing?: { postMessage: (m: unknown) => void } } };
  }
}

export type CommandHandler = (cmd: HostCommand) => Promise<GameEvent | null> | GameEvent | null;

export class Bridge {
  private targetOrigin: string;

  constructor(private handler: CommandHandler, version: string, allowedOrigin = '*') {
    this.targetOrigin = allowedOrigin;
    window.addEventListener('message', (e) => {
      if (allowedOrigin !== '*' && e.origin !== allowedOrigin) return;
      void this.receive(e.data);
    });
    window.KongjingGarden = { receive: (m) => void this.receive(m), version };
  }

  get embedded(): boolean {
    return window.parent !== window || !!window.KongjingHost || !!window.webkit?.messageHandlers?.kongjing;
  }

  async receive(data: unknown) {
    let cmd: ReturnType<typeof parseCommand>;
    try {
      cmd = parseCommand(data);
    } catch (err) {
      this.send({ type: 'error', payload: { message: (err as Error).message } });
      return;
    }
    if (!cmd) return;
    try {
      const reply = await this.handler(cmd);
      if (reply) this.send(reply, cmd.id);
    } catch (err) {
      this.send({ type: 'error', payload: { message: (err as Error).message, command: cmd.type } }, cmd.id);
    }
  }

  send(ev: GameEvent, id?: string) {
    const msg = envelope(ev, id);
    const json = JSON.stringify(msg);
    if (window.parent !== window) window.parent.postMessage(msg, this.targetOrigin);
    const h = window.KongjingHost;
    if (h?.postMessage) h.postMessage(json);
    else if (h?.onGardenEvent) h.onGardenEvent(json);
    window.webkit?.messageHandlers?.kongjing?.postMessage(msg);
    window.dispatchEvent(new CustomEvent('kongjing-garden', { detail: msg }));
  }
}
