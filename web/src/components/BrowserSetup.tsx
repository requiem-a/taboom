import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, Loader2, RefreshCw } from 'lucide-react';
import {
  inspectCurrentBrowserExtension, sendCurrentBrowserPairing, requestExtensionPoll,
  type CurrentBrowserAgent,
} from '../api/extensionBridge';
import type { ViewContext } from '../types/views';
import './BrowserSetup.css';

type Stage = 'checking' | 'missing' | 'ready' | 'waiting' | 'offline' | 'repair' | 'online' | 'error';
const pairingFlights = new Map<string, Promise<{ accepted: boolean; error?: string } | null>>();

function pairCurrentProfile(client: ViewContext['client'], service: string, target: CurrentBrowserAgent) {
  const active = pairingFlights.get(target.profileId);
  if (active) return active;
  const flight = (async () => {
    const created = await client.createPairing({id: target.profileId, name: target.name, browser: target.browser});
    if (created.profileId !== target.profileId) throw new Error('配对个人资料不匹配。');
    return sendCurrentBrowserPairing({profileId: target.profileId, baseUrl: service, ticket: created.ticket});
  })().finally(() => pairingFlights.delete(target.profileId));
  pairingFlights.set(target.profileId, flight);
  return flight;
}

export function BrowserSetup({ctx, autoPrompt}: {ctx: ViewContext; autoPrompt: boolean}) {
  const {client, baseUrl, refreshProfiles} = ctx;
  const [agent, setAgent] = useState<CurrentBrowserAgent | null>(null);
  const [stage, setStage] = useState<Stage>('checking');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const prompted = useRef(false);
  const pending = useRef(0);
  const address = new URL(baseUrl);
  const service = 'http://127.0.0.1:' + (address.port || '80');
  const edge = /Edg\//.test(navigator.userAgent);
  const label = agent?.browser ?? (edge ? 'Edge' : 'Chrome');

  async function pair(target: CurrentBrowserAgent) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      const result = await pairCurrentProfile(client, service, target);
      if (!result?.accepted) {
        prompted.current = false;
        setNotice(result?.error || '扩展未响应。重新加载扩展后请刷新本页。');
        return;
      }
      pending.current = Date.now() + 120_000;
      setStage('waiting');
      setRevision(r => r + 1);
    } catch (error) {
      prompted.current = false;
      const status = (error as {status?:number}).status;
      setNotice(status === 404 ? '本机服务版本较旧，请先退出旧服务，再启动 TabOOM 0.2.0。'
        : status === 409 ? '此资料已经登记。请核对扩展选项里的地址和专属令牌。'
        : '没有取得配对请求。请检查本机服务并重试。');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let stopped = false, reading = false;
    let timer: number;
    let last: Stage | undefined;
    const inspect = async () => {
      if (reading || stopped) return;
      reading = true;
      clearTimeout(timer);
      let next: Stage = 'error';
      try {
        const current = await inspectCurrentBrowserExtension();
        if (stopped) return;
        setAgent(current);
        if (!current) next = 'missing';
        else if (!current.enabled) {
          if (pending.current > Date.now()) next = 'waiting';
          else {
            const list = await client.listProfiles();
            if (stopped) return;
            next = list.some(p => p.id === current.profileId) ? 'repair' : 'ready';
            if (pending.current) {
              pending.current = 0;
              setNotice('配对已过期，请再次连接。');
            } else if (autoPrompt && !prompted.current && next === 'ready') {
              prompted.current = true;
              void pair(current);
            }
          }
        } else if (current.baseUrl !== service && current.baseUrl !== baseUrl) next = 'repair';
        else {
          if (last !== 'online') requestExtensionPoll('windows-now');
          const reports = await client.listWindows();
          const live = reports.find(item => item.profileId === current.profileId);
          next = live && Date.now() - live.updatedAt < 90_000 ? 'online' : 'offline';
          if (next === 'online' && !stopped) {
            pending.current = 0;
            setNotice('');
            await refreshProfiles();
          }
        }
      } catch { next = 'error'; }
      finally {
        reading = false;
        if (!stopped) {
          last = next;
          setStage(next);
          timer = window.setTimeout(inspect, ['waiting','offline'].includes(next) ? 1800 : next === 'online' ? 20000 : 6000);
        }
      }
    };
    void inspect();
    window.addEventListener('focus', inspect);
    return () => { stopped = true; clearTimeout(timer); window.removeEventListener('focus', inspect); };
  }, [client, baseUrl, service, revision, refreshProfiles, autoPrompt]);

  const help: Record<Stage, string> = {
    checking: '正在检查当前个人资料的 TabOOM 扩展…',
    missing: '未检测到扩展。打开 ' + (edge ? 'edge://extensions' : 'chrome://extensions') +
      '，已安装请点“重新加载”并刷新本页。首次安装请开启开发者模式，加载下方目录。',
    ready: '已找到扩展，正在为当前个人资料建立一次性本机连接，无需复制令牌。',
    waiting: '正在等待扩展报告窗口心跳。配对请求两分钟内有效，过期后会自动重新尝试。',
    offline: '已保存连接，正在等待窗口心跳。若长时间未更新，请检查扩展的本机访问权限和端口。',
    repair: '这份资料已有其他连接设置或登记记录。请在扩展选项核对端口和资料 ID。如专属令牌已失效，可在浏览器配置中手动轮换后重新填入。',
    online: '窗口预览已同步。仅在你发起归档时保存网页。',
    error: '读取连接状态失败，请确认本机服务正在运行。',
  };
  const online = stage === 'online';
  const active = ['waiting', 'checking', 'offline'].includes(stage) || busy;
  return <section aria-label="当前浏览器连接" className={'card browser-setup' + (online ? ' is-live' : '')}>
    <div className="setup-head">
      <div>
        <h2 className="card-title">{online ? label + ' 已连接' : '连接当前 ' + label}
          {agent && <span className="setup-name">{agent.name}</span>}
        </h2>
        <p role="status">{help[stage]}</p>
      </div>
      <div className="setup-actions">
        {online && agent ? <button className="btn btn-secondary" onClick={() => ctx.navigate('windows', {profileId:agent.profileId})}>查看窗口</button>
          : stage === 'ready' && agent ? <button className="btn btn-primary" disabled={busy} onClick={() => void pair(agent)}>连接当前 {label}</button>
          : stage === 'waiting' && agent ? <button className="btn btn-secondary" disabled={busy} onClick={() => void pair(agent)}>重新发起配对</button>
          : stage === 'missing' ? <button className="btn btn-secondary" onClick={() => location.reload()}>刷新本页</button>
          : null}
        {!online && <button className="btn btn-ghost" disabled={busy} onClick={() => {setNotice(''); setRevision(r => r + 1);}}>
          <RefreshCw size={14}/>重新检测</button>}
      </div>
    </div>
    {stage === 'missing' && <code>%LOCALAPPDATA%\Programs\TabOOM\extension</code>}
    {notice && <p role="alert">{notice}</p>}
    <ol>{['本机服务 · ' + address.port,'扩展已安装','资料已登记','收到窗口心跳'].map((title,index) => {
      const done = [stage !== 'error', !!agent, !!agent?.enabled && stage !== 'repair', online][index];
      return <li key={title} className={done ? 'done' : ''}>
        {done ? <CheckCircle2 size={15}/> : active && (index === 1 && !agent || index === 2 && !!agent && !agent.enabled || index === 3 && agent?.enabled)
          ? <Loader2 className="spin" size={15}/> : <Circle size={15}/>}
        {title}
      </li>;
    })}</ol>
  </section>;
}
