import { screenStyles } from '@/src/features/common/screen';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Crypto from 'expo-crypto';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, AppState, BackHandler, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePlatform } from '@/src/providers/platform-provider';
import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import {
  actionsFor, addPost, approvals, decide, type Purchase, checklist, closed, createTask, dueTomorrow, isLate, labels, listPosts, loadDesk, loadTeamAlert,
  listCount, loadPhoto, rowsFor, seats, sendMove, undoReview,
  type Board, type Filter, type Post, type ReportPhoto, type Seat, type Stage, type Task,
} from '@/src/features/team/desk';
import { selectPhoto } from '@/src/features/team/photo';

const tabs = { action: '내가 처리', open: '진행 전체', done: '오늘 완료' };
const day = (d: Date) => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
const stamp = (iso: string) => new Date(Date.parse(iso)+32400000).toISOString().slice(5,16).replace('T',' ');
const mode = (task: Task) => task.requires_review ? '전무 확인 후 종결' : '담당자 완료 시 자동 종결';
type Op = { stage: Stage; label: string };

function Action({ label, onPress, primary = false, disabled = false, selected, hint }: {
  label: string; onPress: () => void; primary?: boolean; disabled?: boolean; selected?: boolean; hint?: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected }} accessibilityHint={hint} disabled={disabled}
    onPress={onPress} style={({ pressed })=>[s.button, primary && s.active, (pressed || disabled) && s.dim]}>
    <Text style={[s.buttonText, primary && s.white]}>{selected ? '✓ ' : ''}{label}</Text>
  </Pressable>;
}

export default function TeamScreen() {
  const { alert } = useLocalSearchParams<{ alert?: string }>();
  const event = typeof alert === 'string' ? alert : '';
  const { client, session, phase } = usePlatform();
  const router = useRouter();
  if (phase !== 'ready' || !client || !session) return <View style={s.center}>
    <Text style={s.title}>팀 업무</Text><Action label="직원 홈으로" onPress={()=>router.replace('/')} />
  </View>;
  return <Desk key={session.user.id + event} event={event} client={client} />;
}

function Desk({ client, event }: { client: PlatformSupabaseClient; event: string }) {
  const pendingAlert = useRef(event);
  const [result, setResult] = useState<{type:'approved'|'declined';item:string;note:string}>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [board, setBoard] = useState<Board|null>(null);
  const [filter, setFilter] = useState<Filter>('action');
  const [taskId, setTaskId] = useState('');
  const [pending, setPending] = useState<Purchase[]|null|undefined>(undefined);
  const [purchase, setPurchase] = useState<Purchase>();
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState<Op|null>(null);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [undo, setUndo] = useState<Task|null>(null);
  const [dirty, setDirty] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const sequence = useRef(0);
  const posting = useRef(false);
  const detail = useRef(false);
  const task = board?.tasks.find(t=>t.id===taskId);
  detail.current = !!taskId || creating || !!purchase;
  const revision = useRef<number|undefined>(undefined);
  const identity = useRef<Seat|undefined>(undefined);
  const reset = useCallback(()=>{
    setAction(null);setTaskId('');setCreating(false);setPurchase(undefined);setDirty(false);
    revision.current=undefined;scroll.current?.scrollTo({y:0,animated:false});
  },[]);
  const refresh = useCallback(async (quiet=false) => {
    const n=++sequence.current;
    try {
      const next=await loadDesk(client);
      if(n!==sequence.current)return;
      if (!next || (identity.current && identity.current!==next.seat)) {
        setResult(undefined);reset();setUndo(null);setNotice('');setError(next?'담당 권한이 변경되었습니다.':'현재 계정으로는 팀 업무를 열 수 없습니다.');
      } else setError('');
      identity.current=next?.seat;
      setBoard(next);setVisible(true);
      let list: Purchase[] | null = [];
      if(next?.seat==='director') {
        if (!quiet) setPending(undefined);
        list=await approvals(client).catch(()=>null);
        if(n===sequence.current)setPending(list);
      } else setPending([]);
      if (!next || n!==sequence.current || !pendingAlert.current || detail.current) return;
      const target=await loadTeamAlert(client,pendingAlert.current).catch(()=>undefined);
      if(n!==sequence.current || detail.current)return;
      if(target===undefined || (target?.type==='purchases' && !list)){
        setError('알림을 불러오지 못했습니다. 새로고침해 주세요.');
        return;
      }
      pendingAlert.current='';
      if(target?.type==='tasks'){
        const job=next.tasks.find(t=>t.id===target.id && t.revision===target.revision);
        if(job){setTaskId(job.id);revision.current=job.revision;return}
      }else if(target?.type==='purchases'){
        const order=list?.find(p=>p.id===target.id && p.revision===target.revision);
        if(order){setPurchase(order);return}
      }else if(target && 'item' in target){
        setResult(target);
        return;
      }
      setNotice('이미 변경되었거나 확인할 수 없는 알림입니다. 최신 목록을 확인해 주세요.');
    } catch {
      if(n!==sequence.current)return;
      if (!quiet) setVisible(false);
      setError('연결을 확인하고 새로고침해 주세요.');
    }
  },[client,reset]);
  useFocusEffect(useCallback(()=>{
    let active=AppState.currentState==='active';
    if(active)void refresh();
    const subscription=AppState.addEventListener('change',state=>{
      active=state==='active';
      if(!active){sequence.current++;setVisible(false);setUndo(null);setResult(undefined)}
      else if(!posting.current)void refresh();
    });
    const timer=setInterval(()=>{
      if(active&&!posting.current&&!detail.current)void refresh(true);
    },60000);
    return ()=>{sequence.current++;clearInterval(timer);subscription.remove();setVisible(false)};
  },[refresh]));
  useEffect(()=>{
    if (!undo) return;
    const timer=setTimeout(()=>setUndo(null),10000);
    return ()=>clearTimeout(timer);
  },[undo]);
  useEffect(()=>{
    if(board && taskId && !task){reset();setNotice('담당이 변경됐거나 목록에서 제외된 업무입니다.')}
  },[board,taskId,task,reset]);
  function back(){
    if(posting.current)return;
    const leave=()=>{
      setError('');setNotice('');
      if(action){setAction(null);setDirty(false)}
      else if(creating||taskId||purchase){reset();void refresh()}
      else if(router.canGoBack())router.back();else router.replace('/');
    };
    if(dirty)Alert.alert('작성 중인 내용이 있습니다','저장하지 않고 닫을까요?',[
      {text:'계속 작성',style:'cancel'},{text:'저장하지 않고 닫기',onPress:leave,style:'destructive'},
    ]);else leave();
  }
  useEffect(()=>{
    const sub=BackHandler.addEventListener('hardwareBackPress',()=>{back();return true});
    return ()=>sub.remove();
  });
  const stale=!!task && revision.current!==task.revision;
  async function commit(fn:()=>Promise<unknown>,message:string,review?:Task,stay=false){
    if(posting.current || stale || !visible)return false;
    posting.current=true;sequence.current++;setBusy(true);setError('');setUndo(null);setNotice('');
    try {
      await fn();
      if(!stay)reset();
      setDirty(false);setNotice(message);if(review)setUndo(review);
      if(!stay)setVisible(false);
      await refresh(stay);
      return true;
    }catch(e){
      const err=e as {message?:string;code?:string};
      if(err.code==='42501'){
        reset();setBoard(null);setError('처리 권한이 변경되었습니다. 다시 확인해 주세요.');
      } else if(err.message==='STALE') {
        setError('다른 곳에서 변경된 업무입니다. 최신 상태를 확인해 주세요.');await refresh(true);
      } else setError(err.message==='PHOTO_CAPACITY'?'사진 보관 한도에 도달했습니다. 사진을 빼고 제출해 주세요.':
        err.message==='INVALID_PHOTO'?'다른 사진을 선택해 주세요.':
        '저장 여부를 확인하지 못했습니다. 같은 내용을 다시 등록하기 전에 새로고침해 주세요.');
      scroll.current?.scrollTo({y:0});
      return false;
    }finally{posting.current=false;setBusy(false)}
  }
  function choose(t:Task,op:Op) {
    if(!taskId){setTaskId(t.id);revision.current=t.revision}
    if(t.stage==='review'&&op.stage==='closed'){
      void commit(()=>sendMove(client,t,'closed',''),'완료를 확인했습니다.',t);return;
    }
    setAction(op);setNotice('');setError('');scroll.current?.scrollTo({y:0,animated:false});
  }
  const available=visible&&board;
  const tasks=board?rowsFor(board,filter):[];
  const countFor = (key:Filter) => board && listCount(board.seat,key,
    key===filter ? tasks.length : rowsFor(board,key).length,pending);
  return <KeyboardAvoidingView style={[s.page,{paddingTop:insets.top}]} behavior={Platform.OS==='ios'?'padding':undefined}>
    <View style={s.bar}>
      <Action label={creating||taskId||purchase?'뒤로':'직원 홈'} onPress={back} disabled={busy}/>
      <Text accessibilityRole="header" style={s.title}>{purchase?'구매 결정':creating?'업무 지시':action?.label|| (task?'업무 상세':'팀 업무')}</Text>
      <Action label="새로고침" onPress={()=>void refresh(true)} disabled={busy}/>
    </View>
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content,{paddingBottom:insets.bottom+32}]}>
      {notice ? <View style={s.feedback}><Text accessibilityLiveRegion="polite" style={s.bold}>{notice}</Text>
        {undo&&available?<Action label="실행 취소" onPress={()=>void commit(()=>undoReview(client,undo),'검토 대기로 되돌렸습니다.')} />:null}
      </View>:null}
      {error?<Text accessibilityRole="alert" style={s.warning}>{error}</Text>:null}
      {!available&&!error?<Text style={s.body}>{busy?'처리 중…':'업무 확인 중…'}</Text>:null}
      {board?<View style={!visible?s.hidden:undefined} pointerEvents={busy?'none':'auto'}>
        {purchase?<Decision order={purchase} dirty={setDirty}
          blocked={busy||!pending?.some(p=>p.id===purchase.id&&p.revision===purchase.revision)}
          submit={(yes,note)=>void commit(()=>decide(client,purchase,yes,note),yes?'구매를 승인했습니다.':'반려 사유를 전달했습니다.')} />
        :creating?<CreateForm board={board} dirty={setDirty} save={data=>commit(()=>createTask(client,data),'담당자에게 업무를 전달했습니다.').then(ok=>{if(ok)setFilter('open')})} />
        :task?<View style={s.stack}>
          <Summary t={task} board={board}/>
          {stale?<Text style={s.warning}>업무 상태가 바뀌었습니다. 작성 중인 내용을 확인한 뒤 목록에서 다시 열어 주세요.</Text>:null}
          {action?<MoveForm task={task} action={action} dirty={setDirty} blocked={stale}
             onSubmit={(note,checks,photo)=>void commit(()=>sendMove(client,task,action.stage,note,checks,photo),
               photo?'현장 사진과 보고 내용을 함께 저장했습니다.':action.label+' 처리했습니다.')} />
          :<>
            <View style={s.row}>{actionsFor(board,task).map((op,i)=>
              <Action key={op.stage} label={op.label} primary={i===0} disabled={dirty||stale||busy} onPress={()=>choose(task,op)}/>)}</View>
            <Thread key={task.id} client={client} task={task} visible={visible} dirty={setDirty} blocked={stale||busy}
              post={(id,note,jpeg)=>commit(()=>addPost(client,task,id,note,jpeg),jpeg?'사진과 댓글을 등록했습니다.':'댓글을 등록했습니다.',undefined,true)}/>
            <View style={s.card}>
              <Text accessibilityRole="header" style={s.title}>진행 이력</Text>
              {[...task.events].reverse().map((e,i)=><View key={i} style={s.event}>
                <Text style={s.muted}>{stamp(e.at)} · {e.undo?'확인 취소':e.from_seat&&e.seat?seats[e.from_seat]+' → '+seats[e.seat]:labels[e.stage]}</Text>
                {e.note?<Text style={s.body}>{e.note}</Text>:null}
              </View>)}
            </View>
          </>}
        </View>:<View style={s.stack}>
          {result ? <View style={[s.feedback, result.type==='declined' && s.declined]}>
            <Text accessibilityLiveRegion="polite" style={result.type==='approved'?s.link:s.warning}>
              {result.type==='approved'?'구매 승인':'구매 반려'}
            </Text>
            <Text style={s.title}>{result.item}</Text>
            {result.note?<Text style={s.body}>{result.type==='approved'?'전달 사항':'반려 사유'} · {result.note}</Text>:null}
            <Action label="확인" onPress={()=>setResult(undefined)}/>
          </View> : null}
          <View style={s.row}>
            <Text style={[s.bold,s.fill]}>{seats[board.seat]} · {board.today}</Text>
            {board.seat==='director'?<Action label="업무 지시" primary onPress={()=>{setCreating(true);setNotice('');setUndo(null);scroll.current?.scrollTo({y:0})}}/>:null}
          </View>
          <View style={s.row}>{(Object.keys(tabs) as Filter[]).map(key=>{
            const count=countFor(key);
            return <Action key={key} label={count===null ? tabs[key] : tabs[key]+' '+count} primary={filter===key} selected={filter===key} onPress={()=>setFilter(key)} />;
          })}</View>
          {filter==='action'&&board.seat==='director'?pending===undefined?
            <Text style={s.muted}>구매 승인 요청을 확인하고 있습니다.</Text>:pending===null?
            <Text style={s.warning}>구매 요청을 불러오지 못했습니다. 새로고침해 주세요.</Text>:
            pending.map(p=><Pressable accessibilityRole="button" key={p.id} style={s.card} onPress={()=>{setNotice('');setUndo(null);setPurchase(p)}}>
              <Text style={s.link}>{seats[p.seat]} · 구매 승인 요청 · {p.due}</Text>
              <Text style={s.title}>{p.item} · {p.amount.toLocaleString('ko-KR')}원</Text>
              <Text style={s.body}>{p.vendor} · {p.qty}</Text>
            </Pressable>):null}
          <Text style={s.muted}>업무 목록 · 1분마다 자동 갱신</Text>
          {tasks.map(t=><View key={t.id} style={s.card}>
            <Pressable accessibilityRole="button" onPress={()=>{
              setTaskId(t.id);revision.current=t.revision;setUndo(null);setNotice('');scroll.current?.scrollTo({y:0,animated:false});
            }} style={s.stack}>
              <Summary board={board} t={t} compact/>
              <Text style={s.link}>상세 · 댓글 · 현장 사진  ›</Text>
            </Pressable>
          </View>)}
          {!error&&countFor(filter)===0?<Text style={s.body}>{filter==='action'?'지금 처리할 업무가 없습니다.':'해당 업무가 없습니다.'}</Text>:null}
        </View>}
      </View>:null}
    </ScrollView>
  </KeyboardAvoidingView>;
}

function Summary({t,board,compact=false}:{t:Task;board:Board;compact?:boolean}){
  const tomorrow=dueTomorrow(board,t);
  const date=tomorrow?'내일 마감':t.due===board.today?'오늘 마감':isLate(board,t)?t.due+' 기한 초과':t.due+' 기한';
  const note=t.result_note||t.last_event.note;
  return <View style={s.stack}>
    <Text style={tomorrow||isLate(board,t)||t.stage==='issue'?s.warning:s.link}>
      {seats[t.seat]} · {labels[t.stage]} · {closed(t)?stamp(t.last_event.at):date}
    </Text>
    <Text style={s.title}>{t.title}</Text>
    {!compact||!note?<Text style={s.body} numberOfLines={compact?2:undefined}>{t.goal}</Text>:null}
    {note?<Text style={s.body} numberOfLines={compact?3:undefined}>{note}</Text>:null}
    <Text style={s.muted}>{mode(t)}</Text>
  </View>;
}

type Dirty = (dirty:boolean)=>void;
function Entry({label,value,change,max=1200}:{label:string;value:string;change:(v:string)=>void;max?:number}){
  return <View style={s.stack}><Text style={s.bold}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={change} multiline={max>160} maxLength={max}
      textAlignVertical="top" style={[s.input,max>160&&s.long]} />
  </View>;
}
function Check({label,on,toggle}:{label:string;on:boolean;toggle:()=>void}){
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{checked:on}} onPress={toggle} style={s.check}>
    <Text style={[s.tick,on&&s.active]}>{on?'✓':' '}</Text><Text style={[s.body,s.fill]}>{label}</Text>
  </Pressable>;
}
function Decision({order,dirty,blocked,submit}:{order:Purchase;dirty:Dirty;blocked:boolean;submit:(yes:boolean,note:string)=>void}){
  const [note,setNote]=useState('');
  return <View style={s.card}>
    <Text style={s.link}>{seats[order.seat]} · 결정 기한 {order.due}</Text>
    <Text style={s.title}>{order.item} · {order.amount.toLocaleString('ko-KR')}원</Text>
    <Text style={s.body}>{order.vendor} · {order.qty} · 재고 {order.stock||'미기재'}</Text>
    {order.note?<Text style={s.body}>{order.note}</Text>:null}
    <Text style={s.muted}>조건이나 한도가 달라지면 재상신합니다. 승인 범위 안에서는 추가 결재 없이 종결됩니다.</Text>
    <Entry label="전달 사항 (반려 시 필수)" max={600} value={note} change={v=>{setNote(v);dirty(!!v)}}/>
    {blocked?<Text style={s.warning}>처리 중이거나 요청이 바뀌었습니다. 목록에서 다시 확인하세요.</Text>:null}
    <View style={s.row}><Action primary label="구매 승인" disabled={blocked} onPress={()=>submit(true,note)}/>
      <Action label="반려" disabled={blocked||!note.trim()} onPress={()=>submit(false,note)}/></View>
  </View>;
}
function CreateForm({board,save,dirty}:{board:Board;save:(data:Parameters<typeof createTask>[1])=>void;dirty:Dirty}){
  const [id]=useState(()=>Crypto.randomUUID());
  const [seat,setSeat]=useState<Seat>();
  const [title,setTitle]=useState('');
  const [goal,setGoal]=useState('');
  const [due,setDue]=useState(board.today);
  const [dateOpen,setDateOpen]=useState(false);
  const [review,setReview]=useState(false);
  return <View style={s.stack}>
    <Text style={s.bold}>담당자</Text>
    <View style={s.row}>{(Object.keys(seats) as Seat[]).map(k=>
      <Action key={k} label={seats[k]+(board.unstaffed.includes(k)?' · 미연결':'')} primary={k===seat} selected={k===seat}
        disabled={board.unstaffed.includes(k)} onPress={()=>{dirty(true);setSeat(k)}}/>)}</View>
    <Entry label="업무명" value={title} max={160} change={v=>{setTitle(v);dirty(true)}}/>
    <Entry label="완료 기준과 제출할 결과" value={goal} change={v=>{setGoal(v);dirty(true)}}/>
    <Action label={'기한  '+due} onPress={()=>setDateOpen(true)}/>
    {dateOpen?<DateTimePicker value={new Date(due+'T12:00:00')} minimumDate={new Date(board.today+'T00:00:00')}
      onDismiss={()=>setDateOpen(false)} onValueChange={(_,d)=>{setDateOpen(false);dirty(true);setDue(day(d))}}/>:null}
    <Check label="전무 검토 후 종결" on={review} toggle={()=>{dirty(true);setReview(!review)}}/>
    <Text style={s.muted}>{review?'보고를 검토하고 완료를 확인합니다.':'담당자가 결과를 남기면 바로 끝납니다.'}</Text>
    <Action label="지시 전달" primary disabled={!seat||board.unstaffed.includes(seat)||!title.trim()||!goal.trim()||due<board.today}
      onPress={()=>seat&&save({id,seat,title,goal,due,requires_review:review})}/>
  </View>;
}
function PhotoField({ jpeg, blocked, selecting, setSelecting, change }: {
  jpeg?: string; blocked: boolean; selecting: boolean;
  setSelecting: (busy: boolean) => void; change: (next?: string) => void;
}) {
  const [error, setError] = useState('');
  const picking = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function choose(camera: boolean) {
    if (picking.current || blocked) return;
    picking.current = true;
    setSelecting(true);
    setError('');
    try {
      const photo = await selectPhoto(camera);
      if (mounted.current && photo) change(photo);
    } catch {
      if (mounted.current) setError(camera
        ? '촬영한 사진을 준비하지 못했습니다. 다시 촬영하거나 앨범에서 선택해 주세요.'
        : '사진을 준비하지 못했습니다. 다른 사진을 선택해 주세요.');
    } finally {
      picking.current = false;
      if (mounted.current) setSelecting(false);
    }
  }
  return <View style={s.stack}>
    <Text style={s.bold}>현장 사진 1장 (선택)</Text>
    <Text style={s.muted}>일반 사진은 60일 후 삭제됩니다. 전무와 현재 담당 팀이 봅니다. 인계하면 새 담당 팀에 전달됩니다. 얼굴, 개인정보, 면담 기록은 담지 마세요.</Text>
    {jpeg ? <Image source={{uri:'data:image/jpeg;base64,'+jpeg}} style={s.photo}
      resizeMode="contain" accessibilityLabel="첨부할 사진" /> : null}
    <View style={s.row}>
      {Platform.OS==='android' ? <Action label={jpeg?'다시 촬영':'사진 촬영'} disabled={blocked||selecting}
        onPress={()=>void choose(true)}/> : null}
      <Action label={jpeg?'앨범에서 교체':'앨범에서 선택'} disabled={blocked||selecting} onPress={()=>void choose(false)}/>
      {jpeg ? <Action label="사진 빼기" disabled={blocked||selecting} onPress={()=>{setError('');change()}}/> : null}
    </View>
    {selecting ? <Text accessibilityLiveRegion="polite" style={s.muted}>사진 준비 중…</Text> : null}
    {error ? <Text accessibilityRole="alert" style={s.warning}>{error}{jpeg?' 기존 사진을 유지했습니다.':''}</Text> : null}
  </View>;
}

function MoveForm({task,action,dirty,blocked,onSubmit}:{task:Task;action:Op;dirty:Dirty;blocked:boolean;onSubmit:(text:string,checks:number[],photo?:ReportPhoto)=>void}){
  const [notes,setNotes]=useState('');
  const [photo,setPhoto]=useState<ReportPhoto>();
  const [selecting,setSelecting]=useState(false);
  const [checks,setChecks]=useState<number[]>(()=>[...task.events].reverse().find(e=>e.checks)?.checks||[]);
  const items=task.stage==='doing'&&['review','closed'].includes(action.stage)?checklist(task):[];
  return <View style={s.stack}>
    <Entry label={task.stage==='new'?'이해한 내용과 첫 행동':action.label+' 내용'} value={notes} change={v=>{setNotes(v);dirty(true)}}/>
    {items.map((label,i)=><Check key={i} label={label} on={checks.includes(i)} toggle={()=>{
      dirty(true);setChecks(checks.includes(i)?checks.filter(x=>x!==i):checks.concat(i));
    }}/>)}
    {task.stage==='doing' ? <View style={s.card}>
      <PhotoField jpeg={photo?.jpeg} blocked={blocked} selecting={selecting} setSelecting={setSelecting}
        change={jpeg=>{setPhoto(jpeg?{jpeg,post:Crypto.randomUUID()}:undefined);dirty(true)}}/>
    </View> : null}
    <Action label={photo?'사진과 함께 '+action.label:action.label} primary
      disabled={blocked||selecting||!notes.trim()||items.some((_,i)=>!checks.includes(i))}
      onPress={()=>onSubmit(notes,checks,photo)}/>
  </View>;
}

function Thread({client,task,visible,dirty,blocked,post}:{
  client:PlatformSupabaseClient;task:Task;visible:boolean;dirty:Dirty;blocked:boolean;
  post:(id:string,note:string,jpeg?:string)=>Promise<boolean>;
}){
  const [posts,setPosts]=useState<Post[]>([]);
  const [writing,setWriting]=useState(false);
  const noteRef=useRef('');
  const [note,setNote]=useState('');
  const [jpeg,setJpeg]=useState<string>();
  const [expanded,setExpanded]=useState<{id:string;bytes:string}>();
  const [error,setError]=useState('');
  const [selecting,setSelecting]=useState(false);
  const [reload,setReload]=useState(0);
  const request=useRef(0);
  const entry=useRef('');
  useEffect(()=>{
    let alive=true;
    if(visible){
      listPosts(client,task.id).then(data=>{if(alive)setPosts(data)}).catch(()=>{
        if(alive){setPosts([]);setError('댓글을 확인하지 못했습니다. 다시 불러오세요.')}
      });
    }
    return ()=>{alive=false;request.current++;setExpanded(undefined)};
  },[client,task.id,visible,reload]);
  async function togglePhoto(id:string){
    const ticket=++request.current;
    setExpanded(undefined);setError('');
    if(expanded?.id===id)return;
    try{
      const bytes=await loadPhoto(client,task.id,id);
      if(request.current===ticket)setExpanded({id,bytes});
    }catch{if(request.current===ticket)setError('이 사진을 열 수 없습니다. 권한과 연결을 확인해 주세요.')}
  }
  async function submit(){
    if(!entry.current)entry.current=Crypto.randomUUID();
    const success=await post(entry.current,note,jpeg);
    if(success){
      entry.current='';noteRef.current='';setNote('');setJpeg(undefined);setWriting(false);setError('');setReload(v=>v+1);
    }
  }
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.title}>댓글·현장 사진</Text>
    {!closed(task)&&!writing?<Action label={jpeg||note?'댓글 이어 쓰기':'댓글 작성'} disabled={blocked&&!(jpeg||note)} onPress={()=>setWriting(true)}/>:null}
    {writing&&!closed(task)?<>
      <Entry label="댓글" value={note} max={600} change={v=>{noteRef.current=v;setNote(v);dirty(!!v||!!jpeg)}}/>
      <PhotoField jpeg={jpeg} blocked={blocked} selecting={selecting} setSelecting={setSelecting}
        change={value=>{setJpeg(value);dirty(!!value||!!noteRef.current)}}/>
      <View style={s.row}>
        <Action label={jpeg?'사진과 댓글 등록':'댓글 등록'} disabled={blocked||selecting||!note.trim()} primary onPress={()=>void submit()}/>
        <Action label="작성 접기" disabled={selecting} onPress={()=>setWriting(false)}/>
      </View>
      <Text style={s.muted}>댓글은 업무 상태를 바꾸지 않습니다. 결과 보고는 위의 업무 처리 버튼을 이용하세요.</Text>
    </>:null}
    {!writing&&(jpeg||note)?<Text style={s.muted}>작성 중인 댓글이 있습니다.</Text>:null}
    {[...posts].reverse().map(p=><View style={s.event} key={p.id}>
      <Text style={s.muted}>{seats[p.seat]} · {stamp(p.at)}</Text>
      <Text style={s.body}>{p.note}</Text>
      {p.expired?<Text style={s.muted}>사진 보관 기간 만료</Text>:p.retained?<Text style={s.link}>중요 증빙 보존 중</Text>:null}
      {p.photo?<Action label={expanded?.id===p.id?'사진 접기':'사진 보기'} hint={seats[p.seat]+' · '+stamp(p.at)+' · '+p.note} onPress={()=>void togglePhoto(p.id)}/>:null}
      {expanded?.id===p.id?<Image accessibilityLabel="결과 사진" source={{uri:'data:image/jpeg;base64,'+expanded.bytes}} style={s.photo} resizeMode="contain"/>:null}
    </View>)}
    {error?<><Text style={s.warning}>{error}</Text><Action label="댓글 새로고침" onPress={()=>{setError('');setReload(v=>v+1)}}/></>:null}
    {closed(task)?<Text style={s.muted}>종결된 업무는 읽기만 가능합니다.</Text>:null}
  </View>;
}
const s=StyleSheet.create({
  page:screenStyles.page,center:{flex:1,justifyContent:'center',padding:24,gap:16},
  content:{padding:16,gap:14},stack:{gap:12},row:{flexDirection:'row',gap:8,alignItems:'center',flexWrap:'wrap'},
  bar:{padding:12,backgroundColor:'#fff',flexDirection:'row',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:6},
  fill:{flex:1},hidden:{display:'none'},dim:{opacity:0.5},white:{color:'#fff'},
  title:{fontSize:21,fontWeight:'800',lineHeight:30,color:'#173f31',flexShrink:1},
  link:{fontSize:16,fontWeight:'700',lineHeight:23,color:'#146349'},
  muted:{fontSize:15,color:'#53655f',lineHeight:22},
  body:{fontSize:17,lineHeight:26,color:'#253a32'},
  bold:{fontSize:17,fontWeight:'700',color:'#173f31'},
  warning:{fontSize:16,lineHeight:24,fontWeight:'700',color:'#9a3714'},
  declined:{backgroundColor:'#fff1e5'},
  feedback:{borderRadius:14,padding:14,backgroundColor:'#deefe4',gap:10},
  card:screenStyles.card,
  event:{borderTopWidth:1,borderColor:'#dce6de',paddingTop:12,gap:5},
  button:{maxWidth:'100%',minWidth:48,borderRadius:14,minHeight:48,paddingHorizontal:13,paddingVertical:10,justifyContent:'center',alignItems:'center',
    backgroundColor:'white',borderWidth:1,borderColor:'#b5c9bd'},
  buttonText:{textAlign:'center',fontSize:16,fontWeight:'700',color:'#204c38'},active:{backgroundColor:'#174c37',borderColor:'#174c37'},
  input:{color:'#182e25',fontSize:17,backgroundColor:'white',borderWidth:1,borderColor:'#9eb2a7',padding:12,borderRadius:12,minHeight:50},
  long:{minHeight:100},photo:{width:'100%',height:230,backgroundColor:'#f3f5f3',borderRadius:10},
  check:{flexDirection:'row',gap:12,alignItems:'center',minHeight:48},
  tick:{fontSize:17,minWidth:28,minHeight:28,paddingHorizontal:3,textAlignVertical:'center',textAlign:'center',borderRadius:7,borderWidth:1,borderColor:'#69917b',color:'white'},
});
