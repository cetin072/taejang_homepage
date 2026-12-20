import type { PlatformSupabaseClient as Client } from '@/src/platform/supabase';

export const seats = { director: '전무', office: '운영·홍보', shipping: '물류', field: '현장지원' };
export const labels = {
  new: '인수 대기', doing: '진행 중', issue: '문제 보고', decision: '결정 요청', review: '결과 검토',
  closed: '완료', idea: '개선 제안', declined: '미채택',
};
export type Seat = keyof typeof seats;
export type Stage = keyof typeof labels;
export type Filter = 'action' | 'open' | 'done';
export type Assignment = { id: string; seat: Seat; title: string; goal: string; due: string; requires_review: boolean };
type Event = { at: string; stage: Stage; note?: string; checks?: number[]; from_seat?: Seat; seat?: Seat; undo?: boolean };
export type Task = Assignment & { revision: number; stage: Stage; events: Event[]; last_event: Event; result_note?: string };
export type Board = { seat: Seat; today: string; tasks: Task[]; unstaffed: Seat[] };
export type Post = { id: string; seat: Seat; at: string; note: string; photo: boolean; retained?: boolean; expired?: boolean };

const kstDay = (iso: string) => new Date(Date.parse(iso) + 9 * 3600000).toISOString().slice(0, 10);
export const closed = (t: Task) => t.stage === 'closed' || t.stage === 'declined';
export const isLate = (b: Board, t: Task) => !closed(t) && t.stage !== 'idea' && t.due < b.today;
export const dueTomorrow = (b: Board, t: Task) =>
  b.seat !== 'director' && (t.stage === 'new' || t.stage === 'doing') &&
  Date.parse(t.due) - Date.parse(b.today) === 86400000;
export async function loadDesk(client: Client): Promise<Board | null> {
  const { data, error } = await client.rpc('team_desk_v1', { op: 'board', data: {} });
  if (error?.code === '42501') return null;
  if (error) throw error;
  if (!data) return null;
  const b = data as Board;
  if (!Object.prototype.hasOwnProperty.call(seats, b.seat) || !Array.isArray(b.tasks) ||
    !Array.isArray(b.unstaffed) || !b.today) throw new Error('INVALID_BOARD');
  return b;
}

export function actionsFor(b: Board, t: Task): { stage: Stage; label: string }[] {
  if (b.seat === t.seat) {
    if (t.stage === 'new') return [{ stage: 'doing', label: '인수' }];
    if (t.stage === 'doing') return [
      t.requires_review ? { stage: 'review', label: '결과 제출' } : { stage: 'closed', label: '업무 완료' },
      { stage: 'decision', label: '결정 요청' }, { stage: 'issue', label: '문제 보고' },
    ];
  }
  if (b.seat === 'director') {
    if (t.stage === 'review') return [{ stage: 'closed', label: '완료 확인' }, { stage: 'doing', label: '보완 요청' }];
    if (t.stage === 'decision' || t.stage === 'issue') return [{ stage: 'doing', label: '결정 전달' }];
    if (t.stage === 'idea') return [{ stage: 'new', label: '업무로 채택' }, { stage: 'declined', label: '미채택' }];
  }
  return [];
}
export function rowsFor(b: Board, filter: Filter) {
  const rank = (t: Task) => t.stage === 'issue' ? 0 : isLate(b,t) ? 1 :
    b.seat !== 'director' && t.due === b.today ? 2 : dueTomorrow(b,t) ? 3 :
    t.stage === 'decision' || t.stage === 'new' ? 4 : t.stage === 'review' ? 5 : 6;
  return b.tasks.filter(t => filter === 'done'
    ? t.stage === 'closed' && kstDay(t.last_event.at) === b.today
    : !closed(t) && (filter === 'open' || actionsFor(b,t).length > 0)
  ).sort((a,b) => filter === 'done' ? Date.parse(b.last_event.at) - Date.parse(a.last_event.at)
    : rank(a) - rank(b) || a.due.localeCompare(b.due));
}
export function counts(b: Board) {
  return { action: rowsFor(b, 'action').length, late: b.tasks.filter(t => isLate(b, t)).length };
}

async function request(client: Client, op: string, data: object, name = 'team_desk_v1') {
  const res = await client.rpc(name, { op, data });
  if (res.error) throw res.error;
  if (!res.data) throw new Error('NO_RECEIPT');
  return res.data;
}
export async function createTask(client: Client, task: Assignment) {
  const { id, seat, due, requires_review } = task;
  const title = task.title.trim(), goal = task.goal.trim();
  if (!title || !goal || title.length > 160 || goal.length > 1200) throw new Error('INVALID');
  await request(client, 'create', { id, seat, title, goal, due, requires_review });
}
export function checklist(t: Task): string[] {
  if (!/^\[(입사|퇴사|근태|연차|공단|환경정화|홍보)\] /.test(t.title)) return [];
  const steps = t.goal.split('\n')[0].split(' → ');
  return steps.length === 4 ? steps : ['대상과 기한 확인', '사전 준비 확인', '업무 처리 확인', '최종 결과 확인'];
}
export type ReportPhoto = { post: string; jpeg: string };
export async function sendMove(client: Client, t: Task, stage: Stage, value: string, checks?: number[], photo?: ReportPhoto) {
  const note = value.trim();
  if ((!note && !(t.stage === 'review' && stage === 'closed')) || note.length > 1200) throw new Error('INVALID');
  const data = { id: t.id, revision: t.revision, stage, note };
  const complete = t.stage === 'doing' && (stage === 'closed' || stage === 'review') && checklist(t).length > 0;
  if (complete && (!checks || ![0,1,2,3].every(i => checks.includes(i)))) throw new Error('CHECKS_REQUIRED');
  const payload = complete ? { ...data, checks } : data;
  const op = complete ? 'complete' : 'move';
  if (photo) {
    if (t.stage !== 'doing' || !['issue','decision','review','closed'].includes(stage) || !photo.jpeg || !photo.post)
      throw new Error('INVALID_PHOTO');
    return request(client, op, { ...payload, post: photo.post, jpeg: photo.jpeg }, 'report_team_photo_v1');
  }
  return request(client, op, payload, complete ? 'office_check_v1' : 'team_desk_v1');
}
export const undoReview = (client: Client, t: Task) =>
  request(client, 'move', { id: t.id, revision: t.revision + 1, stage: 'review', note: '' });
export const listPosts = (client: Client, id: string): Promise<Post[]> =>
  request(client, 'list', { id }, 'task_updates_v1');
export const loadPhoto = (client: Client, id: string, post: string): Promise<string> =>
  request(client, 'photo', { id, post }, 'task_updates_v1');
export const addPost = (client: Client, t: Task, post: string, note: string, jpeg?: string) =>
  request(client, 'post', { id: t.id, revision: t.revision, post, note: note.trim(), ...(jpeg ? { jpeg } : {}) }, 'task_updates_v1');

export type Inbox = { action:number; late:number; today:number; fresh:number; decisions:number; purchases:number };
export async function loadInbox(client: Client): Promise<Inbox|null> {
  const { data, error } = await client.rpc('task_updates_v1',{op:'inbox',data:{}});
  if (error?.code === '42501') return null;
  if (error) throw error;
  if (data === null) return null;
  if (!['action','late','today','fresh','decisions','purchases'].every(key =>
    Number.isSafeInteger(data?.[key]) && data[key] >= 0)) throw new Error('INVALID_INBOX');
  return data as Inbox;
}
export type Purchase = {
  id:string; revision:number; seat:Seat; item:string; qty:string; amount:number;
  vendor:string; stock:string; note:string; due:string;
};
export async function approvals(client:Client):Promise<Purchase[]> {
  const items = await request(client,'approvals',{},'task_updates_v1');
  if (!Array.isArray(items)) throw new Error('INVALID_APPROVALS');
  return items;
}
export function listCount(seat: Seat, filter: Filter, tasks: number, pending?: Purchase[] | null) {
  if (seat !== 'director' || filter !== 'action') return tasks;
  return pending == null ? null : tasks + pending.length;
}
export function decide(client:Client, item:Purchase, approve:boolean, note:string) {
  return request(client, approve?'approve':'decline', {
    id:item.id,revision:item.revision,note:note.trim(),
  },'purchase_desk_v1');
}

export type TeamAlert =
  | { type: 'tasks' | 'purchases'; id: string; revision: number }
  | { type: 'approved' | 'declined'; item: string; note: string };

export async function loadTeamAlert(client: Client, event: string): Promise<TeamAlert | null> {
  const { data, error } = await client.rpc('my_team_alert', { p_event: event });
  if (error?.code === '42501' || error?.code === '22P02') return null;
  if (error) throw error;
  if (data == null) return null;
  if ((data.type === 'tasks' || data.type === 'purchases') && typeof data.id === 'string'
    && Number.isSafeInteger(data.revision)) return data;
  if ((data.type === 'approved' || data.type === 'declined') && typeof data.item === 'string'
    && typeof data.note === 'string') return data;
  throw new Error('INVALID_TEAM_ALERT');
}
