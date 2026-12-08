import { useEffect, useRef, useState } from 'react';
import { request } from './api';

type Route = {
  id: string;
  credential_matches: boolean;
  state: string;
  remaining_calls: number;
  template: { provider: string; max_calls: number };
};
type Intent = { connection_id: string; goal: string; request_id: string };

export default function CodingGoal({ project, conversation }: { project: string; conversation: string }) {
  const storageKey = `jarvis.coding-goal.${project}.${conversation}`;
  const receiptKey = storageKey + '.task';
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [pending, setPending] = useState<Intent | null>(() => {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return null;
    try { return JSON.parse(saved) as Intent; } catch { return null; }
  });
  const [goal, setGoal] = useState(pending?.goal || '');
  const [status, setStatus] = useState('');
  const [taskId, setTaskId] = useState(() => localStorage.getItem(receiptKey) || '');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let current = true;
    void request<{ connections: Route[] }>({ action: 'coding_connections', project }).then(
      ({ connections }) => {
        if (current) setRoutes(connections.filter(route => route.credential_matches &&
          route.state === 'active' && route.remaining_calls >= route.template.max_calls &&
          route.template.provider.startsWith('catalogue_auto_')));
      },
      () => { if (current) setStatus('Coding connections are unavailable.'); },
    );
    return () => { current = false; };
  }, [project]);

  async function submit() {
    if (inFlight.current || !goal.trim() || (!pending && routes?.length !== 1)) return;
    const intent = pending || { connection_id: routes![0].id, goal: goal.trim(), request_id: crypto.randomUUID() };
    inFlight.current = true;
    setBusy(true);
    setStatus('');
    try {
      localStorage.setItem(storageKey, JSON.stringify(intent));
      setPending(intent);
      const { task } = await request<{ task: { task_id: string; state: string } }>({
        action: 'coding_goal', id: conversation, body: intent,
      });
      localStorage.setItem(receiptKey, task.task_id);
      localStorage.removeItem(storageKey);
      setPending(null);
      setGoal('');
      setTaskId(task.task_id);
      setStatus(`Coding goal accepted · ${task.state} · ${task.task_id}`);
    } catch {
      setStatus('Could not confirm submission. Retry the same goal to recover its status.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function refreshStatus() {
    try {
      const { task } = await request<{ task: { state: string; phase: string; checkpoint_reason?: string } }>({
        action: 'coding_goal_status', id: conversation, project: taskId,
      });
      setStatus(task.state === 'budget_limited'
        ? task.checkpoint_reason === 'candidate_output_checkpoint'
          ? 'Coding goal paused at a checkpoint · Model response was truncated'
          : `Coding goal paused at a checkpoint · ${task.phase}`
        : `Coding goal · ${task.state} · ${task.phase}`);
    } catch {
      setStatus('Unable to refresh the coding goal status.');
    }
  }

  return (
    <section className="model-turns" aria-label="Coding goal">
      <h3>Coding goal</h3>
      {routes !== null && routes.length !== 1 && !pending && (
        <p>{routes.length ? 'Keep one active Auto connection for this project.' : 'This project needs an approved Auto coding connection.'}</p>
      )}
      {(pending || routes?.length === 1) && (
        <form onSubmit={event => { event.preventDefault(); void submit(); }}>
          <label>Goal and acceptance criteria
            <textarea value={goal} maxLength={8000} required disabled={busy || !!pending}
              onChange={event => setGoal(event.target.value)} />
          </label>
          <button disabled={busy || !goal.trim()}>{pending ? 'Retry same goal' : 'Send to Skyra Code'}</button>
        </form>
      )}
      <p role="status">{status}</p>
      {taskId && <button type="button" onClick={() => void refreshStatus()}>Refresh goal status</button>}
    </section>
  );
}
