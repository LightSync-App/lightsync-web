import { createTorchGovernor, sampleScreen, sampleTorch, showStateAt } from '/assets/safety.js';
import { createTorchActuator } from '/assets/torch-actuator.js';
import { createAudienceStateGate, dispatchAudienceStateMessage } from '/assets/audience-state-gate.js';
import { bindHoldToConfirm, canAudienceOutput, canReturnToAudienceRoom, completeAudienceDeparture, createAudienceLifecycle, createHoldToConfirm } from '/assets/audience-lifecycle.js';
import { createClockProbeId, createClockProbeTracker, medianClockEstimate } from '/assets/clock-sync.js';
import { reconnectDelay } from '/assets/reconnect-policy.js';
import { initTabPill, setButtonProgress } from '/assets/ui-motion.js';
const $=(selector)=>document.querySelector(selector),roomCode=decodeURIComponent(location.pathname.split('/').pop()||''),joinGate=$('#join-gate'),connection=$('#connection'),toastNode=$('#toast');
const updateAudienceTabPill=initTabPill($('#audience-tabs'),'[role=tab].selected');
let socket=null,reconnectTimer=null,state=null,entered=false,confirmed=false,socketReady=false,locallyStopped=false,showEnded=false,roomAvailable=false,serverOffset=0,stream=null,torchTrack=null,screenOn=false,outputMode=null,preferredOutputMode='torch',frame=0,toastTimer=null,audienceSeed=1,audienceIndex=null,audienceGroupIndex=null,selectedGroupIndex=null,initialGroupConfirmed=false,groupUpdatePending=false,clockProbe=null,clockProbeTimer=0,roomClockReady=false,joinPending=false,roomClockSamples=[],controllerClockSamples=[],torchRequestId=0,torchPending=false,joinAttemptId=0;
const governor=createTorchGovernor(),storageKey=`crowdsync.sync.${roomCode}`;
const clockProbeTracker=createClockProbeTracker(),backgroundRoomProbeOwner={};
const audienceLifecycle=createAudienceLifecycle();
const LEAVE_HOLD_DURATION_MS=1200;
const leaveHold=createHoldToConfirm({
  durationMs:LEAVE_HOLD_DURATION_MS,
  onProgress:updateLeaveProgress,
  onCancel:()=>{$('#leave-status').textContent='Leave canceled. Your participation is unchanged.'},
  onConfirm:confirmParticipantLeave,
});
let activeClockConnectionId=0,backgroundRoomProbeId='',backgroundRoomProbeTimeout=0,roomLookupRequest=0;
let reconnectAttempts=0,reconnectStableTimer=0,welcomeTimeout=0;
let stateGate=createAudienceStateGate(roomCode,'');
let liveAudioState=null,lastLiveAudioSequence=0;
const torchActuator=createTorchActuator(()=>activateScreen('Torch control failed. Using your screen instead.'));
let wakeLock=null,wakeLockPending=false,wakeLockRetryTimer=null,liveGuideDismissed=false,backgroundProbeTimer=0,backgroundControllerProbe=null;

try{const savedOutput=sessionStorage.getItem(`${storageKey}.output`);if(savedOutput==='torch'||savedOutput==='screen')preferredOutputMode=savedOutput}catch{}
try{liveGuideDismissed=sessionStorage.getItem(`${storageKey}.guide-dismissed`)==='1'}catch{}
function displayLifecycle(previous,next){
  document.body.dataset.audiencePhase=next.phase.toLowerCase();
  document.body.dataset.finishReason=next.finishReason||'';
  const finished=next.phase==='FINISHED'&&next.finishReason!=='page-closed';
  $('#finished-panel').classList.toggle('hidden',!finished);
  if(finished){
    const unavailable=next.finishReason==='unavailable';
    const participantLeft=next.finishReason==='participant-left';
    $('#finished-title').textContent=participantLeft?'You left the show':unavailable?'Show unavailable':'Show ended';
    $('#finished-message').textContent=participantLeft
      ?'Your light is off. You can return to this room and join again if it is still open.'
      :unavailable?'This room cannot be reached. Check the code or your connection.':'The controller ended this room. Your light is off.';
    $('#finished-retry').textContent=participantLeft?'Return to room':'Try again';
    $('#finished-retry').classList.toggle('hidden',participantLeft?!roomAvailable:!unavailable);
    if(participantLeft)$('#leave-status').textContent='You left the show. Your light is off. Return to the room if you want to rejoin.';
  }
  if(next.phase==='JOINING'&&entered)$('#show-state').textContent=syncReadinessMessage();
  else if(next.phase==='STANDBY'&&confirmed)$('#show-state').textContent=state?.status==='paused'?'Show paused':'Synced — waiting for the show';
  else if(next.phase==='PERFORMING'&&confirmed)$('#show-state').textContent='Show is live';
  else if(next.phase==='FINISHED')$('#show-state').textContent=next.finishReason==='participant-left'?'You left the show':'Show ended';
  if(previous.phase==='PERFORMING'&&next.phase!=='PERFORMING'){
    cancelAnimationFrame(frame);frame=0;turnOutputOff();
  }else if(previous.phase!=='PERFORMING'&&next.phase==='PERFORMING')animate();
}
function updateLifecycle(){
  const previous=audienceLifecycle.current;
  const next=audienceLifecycle.update({connected:socketReady,synchronized:roomClockReady,joined:confirmed,roomStatus:state?.status??null});
  displayLifecycle(previous,next);
  return next;
}
function updateLeaveProgress(value){
  const progress=$('#leave-progress');
  progress.value=value;
  progress.hidden=!leaveHold.active;
  progress.setAttribute('aria-valuetext',value===50?'Halfway':value===100?'Confirmed':leaveHold.active?'Hold to leave':'Canceled');
  if(value===0)$('#leave-status').textContent='Hold to leave. Release early to cancel.';
  else if(value===50)$('#leave-status').textContent='Halfway through leave confirmation. Keep holding.';
  else $('#leave-status').textContent='Leave confirmed. Turning your light off.';
}
function confirmParticipantLeave(){
  if(!entered)return;
  completeAudienceDeparture(turnOutputOff,()=>{
    try{sessionStorage.removeItem(`${storageKey}.reconnect`)}catch{}
    finishParticipation('participant-left');
  });
}
function clearParticipationWork(){
  clearTimeout(toastTimer);toastTimer=0;toastNode.classList.remove('show');
  clearTimeout(reconnectTimer);reconnectTimer=null;
  clearTimeout(reconnectStableTimer);reconnectStableTimer=0;
  clearTimeout(welcomeTimeout);welcomeTimeout=0;
  clearTimeout(clockProbeTimer);clockProbeTimer=0;clockProbe=null;
  clearInterval(backgroundProbeTimer);backgroundProbeTimer=0;
  clearTimeout(backgroundRoomProbeTimeout);backgroundRoomProbeTimeout=0;backgroundRoomProbeId='';
  backgroundControllerProbe=null;
  clockProbeTracker.endConnection(activeClockConnectionId);
}
function finishParticipation(reason){
  const previous=audienceLifecycle.current,wasEntered=entered;
  if(previous.phase==='FINISHED')return;
  leaveHold.cancel();turnOutputOff();
  const next=audienceLifecycle.finish(reason);
  roomLookupRequest++;
  showEnded=reason!=='participant-left'&&reason!=='page-closed';
  entered=false;confirmed=false;socketReady=false;roomClockReady=false;joinPending=false;
  initialGroupConfirmed=false;groupUpdatePending=false;audienceGroupIndex=null;selectedGroupIndex=null;
  joinAttemptId++;clearParticipationWork();clearLiveAudioState();stopTorch();outputMode=null;updateLightControl();selectShowTab(false);
  if(reason==='participant-left')$('#effect-name').textContent='Light is off';
  updateScreenWakeLock();$('#live-guide').classList.add('hidden');$('#audience-tabs').classList.add('hidden');
  $('#leave').hidden=true;$('#audience-controls')?.classList.toggle('hidden',reason==='participant-left'||reason==='page-closed'||showEnded);
  const oldSocket=socket;socket=null;oldSocket?.close();
  displayLifecycle(previous,next);
  if(reason==='participant-left'&&wasEntered)$('#finished-title').focus();
}
function toast(message){toastNode.textContent=message;toastNode.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toastNode.classList.remove('show'),3600)}
function setConnection(status){const connected=status===true,labels={ended:'SHOW ENDED',full:'SHOW FULL',unavailable:'UNAVAILABLE'};connection.textContent=labels[status]||(connected?'CONNECTED':entered?'RECONNECTING':'NOT CONNECTED');connection.classList.toggle('online',connected);connection.classList.toggle('offline',!connected&&status===false);connection.classList.toggle('ended',status==='ended');connection.classList.toggle('full',status==='full');connection.classList.toggle('unavailable',status==='unavailable');}
function scheduleAudienceReconnect(){clearTimeout(reconnectTimer);reconnectTimer=setTimeout(connect,reconnectDelay(reconnectAttempts++))}
function send(data){if(socket?.readyState!==WebSocket.OPEN)return false;try{socket.send(JSON.stringify(data));return true}catch{return false}}
function currentServerTime(){return performance.now()+serverOffset}
function mod(value,base){return((value%base)+base)%base}
function updateLightControl(){const mode=outputMode==='screen'?'screen':outputMode==='torch'?'flashlight':'light',label=`Turn ${mode} ${locallyStopped?'on':'off'}`;const button=$('#torch');button.setAttribute('aria-label',label);button.setAttribute('aria-pressed',String(!!outputMode&&!locallyStopped));button.title=label;$('#torch-label').textContent=label}
function setTorch(wanted){const allowed=canAudienceOutput(audienceLifecycle,{requested:!!wanted,pageVisible:!document.hidden,immersive:window.crowdImmersionActive===true,roomEnabled:!!state?.torchEnabled,optedOut:locallyStopped||showEnded});if(outputMode==='screen'){screenOn=allowed;const output=$('#output');output.style.setProperty('--audience-light-color',screenColorForFrame(currentServerTime()));document.body.classList.toggle('screen-light-on',screenOn);updateLightControl();return}if(torchTrack)void torchActuator.set(allowed);updateLightControl()}
function turnOutputOff(){screenOn=false;document.body.classList.remove('screen-light-on');governor(false,performance.now(),state?.enhancedProtection??true);if(torchTrack)void torchActuator.set(false);updateLightControl()}
function stopTorch(){torchRequestId++;torchPending=false;turnOutputOff();const old=stream;torchTrack=null;stream=null;torchActuator.detach();old?.getTracks().forEach(track=>track.stop());}
function syncCanBeConfirmed(){const outputReady=!!torchTrack||(outputMode==='screen'&&!locallyStopped),groupsReady=!state?.groups?.length||initialGroupConfirmed&&Number.isSafeInteger(selectedGroupIndex)&&state.groups.some(group=>group.index===selectedGroupIndex);return outputReady&&groupsReady}

function syncReadinessMessage(){if(showEnded)return'This room is unavailable. Ask the controller for a new show code.';if(!socketReady)return'Reconnecting while LightSync aligns in the background';if(state?.groups?.length&&!initialGroupConfirmed)return'Choose and confirm your audience section';if(outputMode==='screen'&&locallyStopped)return'Turn your screen light back on to join';if(!torchTrack&&outputMode!=='screen')return'Enable your flashlight or choose screen output';return roomClockReady?'Joining automatically':'Aligning in the background'}
function updateAudienceStatus(message){const status=$('#show-state');if(status.textContent!==message)status.textContent=message}
function updateSectionControls(){const groups=state?.groups||[],valid=Number.isSafeInteger(selectedGroupIndex)&&groups.some(group=>group.index===selectedGroupIndex),selected=groups.find(group=>group.index===selectedGroupIndex),current=groups.find(group=>group.index===audienceGroupIndex),initialButton=$('#confirm-audience-section'),settingsButton=$('#confirm-settings-section');initialButton.disabled=confirmed||!valid||initialGroupConfirmed;initialButton.textContent=initialGroupConfirmed?'Section confirmed':'Confirm section';$('#audience-group-help').textContent=initialGroupConfirmed&&selected?`Confirmed: ${selected.name}. Your phone joins when the room clock aligns.`:'Choose where you are, then confirm. Your phone joins when the room clock aligns.';settingsButton.disabled=!confirmed||!socketReady||groupUpdatePending||!valid||selectedGroupIndex===audienceGroupIndex;settingsButton.textContent=groupUpdatePending?'Updating…':'Confirm section';$('#audience-settings-group-options').querySelectorAll('input').forEach(input=>{input.disabled=groupUpdatePending});$('#audience-section-description').textContent=current?`You are connected to ${current.name}. Choose a different section if needed.`:'Choose the part of the audience this phone represents.';$('#audience-section-status').textContent=groupUpdatePending?'Updating your section…':current?`Currently connected to ${current.name}.`:''}
function updateSyncControls(){updateSectionControls();updateLifecycle();if(entered&&!confirmed)updateAudienceStatus(syncReadinessMessage());joinAudienceWhenReady()}

function updateClockReadout(){updateLifecycle();if(entered&&!confirmed)updateAudienceStatus(syncReadinessMessage())}
function finishClockProbe(probe){if(clockProbe!==probe)return;clearTimeout(clockProbeTimer);clockProbeTimer=0;clockProbe=null;clockProbeTracker.cancelOwner(probe);if(probe.samples){const estimate=medianClockEstimate(probe.samplesData);serverOffset=estimate.offset;updateClockReadout();if(probe.samples>=3)roomClockReady=true}else updateClockReadout('Waiting for room clock samples');updateSyncControls()}
function startClockProbe(){if(!socketReady||socket?.readyState!==WebSocket.OPEN){updateClockReadout('Reconnecting to the room clock');return}if(clockProbe)return;const probe={source:'room',pending:new Map(),controllerPending:new Map(),samples:0,samplesData:[],unavailable:0,rtt:Infinity,offset:serverOffset};clockProbe=probe;updateClockReadout('Aligning to the room clock');for(let index=0;index<5;index++)setTimeout(()=>{if(clockProbe!==probe||socket?.readyState!==WebSocket.OPEN)return;const clientSent=performance.now();let probeId;try{probeId=createClockProbeId()}catch{return}if(!clockProbeTracker.issue({probeId,clientSent,scope:'room',owner:probe,now:clientSent,connection:activeClockConnectionId}))return;probe.pending.set(probeId,clientSent);if(!send({type:'sync',probeId,clientSent})){probe.pending.delete(probeId);clockProbeTracker.cancelProbe(probeId)}},index*300+Math.random()*120);clockProbeTimer=setTimeout(()=>finishClockProbe(probe),2500)}
function median(values){const sorted=[...values].sort((a,b)=>a-b);if(!sorted.length)return 0;const middle=Math.floor(sorted.length/2);return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2}
function applyClockSample(history,networkRtt,offset,label){if(!Number.isFinite(networkRtt)||networkRtt<0||networkRtt>2000||!Number.isFinite(offset))return null;history.push({rtt:networkRtt,offset});if(history.length>7)history.shift();const estimate=medianClockEstimate(history);serverOffset=estimate.offset;updateClockReadout();return estimate}
function recordClockSample(probe,networkRtt,offset){if(!Number.isFinite(networkRtt)||networkRtt<0||networkRtt>2000||!Number.isFinite(offset))return;probe.samples++;probe.samplesData.push({rtt:networkRtt,offset});if(probe.samplesData.length>7)probe.samplesData.shift();const estimate=medianClockEstimate(probe.samplesData);probe.rtt=estimate.rtt;probe.offset=estimate.offset;applyClockSample(probe.source==='controller'?controllerClockSamples:roomClockSamples,networkRtt,offset,probe.source==='controller'?'Controller':'Room clock');if(probe.source==='room'&&roomClockSamples.length>=3)roomClockReady=true;if(probe.samples>=12)finishClockProbe(probe);joinAudienceWhenReady()}
function receiveClockSample(message){const sample=clockProbeTracker.accept(message,{connection:activeClockConnectionId,receivedAt:performance.now()});if(!sample.ok)return;if(sample.owner?.source==='room'){sample.owner.pending.delete(sample.probeId);if(clockProbe===sample.owner)recordClockSample(sample.owner,sample.rtt,sample.offset);return}if(sample.owner===backgroundRoomProbeOwner){if(backgroundRoomProbeId===sample.probeId){backgroundRoomProbeId='';clearTimeout(backgroundRoomProbeTimeout);backgroundRoomProbeTimeout=0}applyClockSample(roomClockSamples,sample.rtt,sample.offset,'Live room sync');if(roomClockSamples.length>=3)roomClockReady=true;updateLifecycle();joinAudienceWhenReady()}}
function sendBackgroundControllerPing(){if(!socketReady||document.hidden||backgroundRoomProbeId)return;const clientSent=performance.now();let probeId;try{probeId=createClockProbeId()}catch{return}if(!clockProbeTracker.issue({probeId,clientSent,scope:'room',owner:backgroundRoomProbeOwner,now:clientSent,connection:activeClockConnectionId}))return;backgroundRoomProbeId=probeId;if(!send({type:'sync',probeId,clientSent})){clockProbeTracker.cancelProbe(probeId);backgroundRoomProbeId='';return}backgroundRoomProbeTimeout=setTimeout(()=>{clockProbeTracker.cancelProbe(probeId);if(backgroundRoomProbeId===probeId)backgroundRoomProbeId='';backgroundRoomProbeTimeout=0},5500)}
function maintainBackgroundProbe(){const shouldRun=socketReady&&!document.hidden&&entered;if(shouldRun===!!backgroundProbeTimer)return;clearInterval(backgroundProbeTimer);backgroundProbeTimer=0;if(shouldRun)backgroundProbeTimer=setInterval(()=>{if(!clockProbe)sendBackgroundControllerPing()},15_000+Math.random()*5_000)}
function receiveControllerSample(message){if(backgroundControllerProbe?.probeId===message.probeId){const sent=backgroundControllerProbe.clientSent;backgroundControllerProbe=null;if(!message.unavailable){const now=performance.now(),rtt=(now-sent)-(message.controllerSent-message.controllerReceived),offset=((message.controllerReceived-sent)+(message.controllerSent-now))/2;applyClockSample(controllerClockSamples,rtt,offset,'Live controller sync')}return}const probe=clockProbe;if(probe?.source!=='controller'||!probe.controllerPending.has(message.probeId))return;const clientSent=probe.controllerPending.get(message.probeId);probe.controllerPending.delete(message.probeId);if(message.unavailable){probe.unavailable++;if(probe.unavailable>=12)finishClockProbe(probe);return}const now=performance.now(),networkRtt=(now-clientSent)-(message.controllerSent-message.controllerReceived),offset=((message.controllerReceived-clientSent)+(message.controllerSent-now))/2;recordClockSample(probe,networkRtt,offset)}
function joinAudienceWhenReady(){if(!socketReady||confirmed||joinPending||!roomClockReady||!syncCanBeConfirmed()||showEnded)return;joinPending=send({type:'confirm-sync',...(state.groups?.length?{groupIndex:selectedGroupIndex}:{})});if(!joinPending)updateClockReadout('Connection lost. Reconnecting')}
function stopLocally(){locallyStopped=true;clearLiveAudioState();stopTorch();if(state)updateSyncControls();$('#show-state').textContent=`${outputMode==='screen'?'Screen light':'Torch'} off on this phone`}
function updateModeSwitch(){const forced=!!state?.screenMode,mode=forced?'screen':outputMode||preferredOutputMode;$('#mode-screen').setAttribute('aria-pressed',String(mode==='screen'));$('#mode-torch').setAttribute('aria-pressed',String(mode==='torch'));$('#mode-torch').disabled=forced;$('#screen-mode-lock').classList.toggle('hidden',!forced);$('#light-mode-description').textContent=forced?'The controller has set all phones to screen output.':mode==='screen'?'Screen mode uses the controller’s chosen colors without camera permission.':'Torch mode uses the physical flash; if unavailable, switch to screen.'}
function renderGroupOptions(options,groups,name,onChange){const key=JSON.stringify(groups.map(group=>[group.index,group.name]));if(options.dataset.groupKey!==key){options.dataset.groupKey=key;options.replaceChildren(...groups.map(group=>{const label=document.createElement('label');label.className='audience-group-option';const input=document.createElement('input');input.type='radio';input.name=name;input.value=String(group.index);const groupName=document.createElement('span');groupName.className='audience-group-name';groupName.textContent=group.name;const count=document.createElement('span');count.className='audience-group-count';label.append(input,groupName,count);input.addEventListener('change',()=>onChange(Number(input.value)));return label}))}groups.forEach((group,index)=>{const label=options.children[index],input=label.querySelector('input');input.checked=group.index===selectedGroupIndex;input.disabled=groupUpdatePending&&name==='settings-group';label.querySelector('.audience-group-count').textContent=`${group.joined} connected`})}
function renderGroups(groups){const section=$('#audience-groups'),settingsSection=$('#audience-section-setting');if(!groups.length){section.classList.add('hidden');settingsSection.classList.add('hidden');return}if(!groups.some(group=>group.index===selectedGroupIndex)){selectedGroupIndex=null;initialGroupConfirmed=false;if(!confirmed){try{const saved=sessionStorage.getItem(`${storageKey}.group`),match=groups.find(group=>group.name===saved);if(match)selectedGroupIndex=match.index}catch{}}}section.classList.toggle('hidden',confirmed);settingsSection.classList.toggle('hidden',!confirmed);renderGroupOptions($('#audience-group-options'),groups,'audience-group',index=>{selectedGroupIndex=index;initialGroupConfirmed=false;try{sessionStorage.setItem(`${storageKey}.group`,state.groups.find(group=>group.index===index).name)}catch{}updateSyncControls()});renderGroupOptions($('#audience-settings-group-options'),groups,'settings-group',index=>{selectedGroupIndex=index;updateSectionControls()});updateSyncControls()}
function rememberOutputMode(mode){preferredOutputMode=mode;try{sessionStorage.setItem(`${storageKey}.output`,mode)}catch{}updateModeSwitch()}
function applyRoomOutputMode(previous,next){const wasForced=!!previous?.screenMode,isForced=!!next.screenMode;if(isForced&&outputMode!=='screen'){stopTorch();outputMode='screen';locallyStopped=false;toast('The controller switched everyone to screen output')}else if(wasForced&&!isForced){stopTorch();outputMode=preferredOutputMode;locallyStopped=outputMode==='torch';toast(outputMode==='torch'?'Screen override ended. Tap Enable torch to turn on your flash.':'Screen mode is back to your device setting')}else if(!outputMode)outputMode=isForced?'screen':preferredOutputMode;updateModeSwitch()}
function screenColorForFrame(now,visual=showStateAt(state,now,audienceGroupIndex)){
  const primary=visual?.screenColor||'#25c3e8',accent=visual?.accentColor||'#a855f7';
  let color=Number.isSafeInteger(visual?.beatIndex)&&visual.beatIndex>=0
    ?visual.beatIndex%2?accent:primary
    :!visual||!['rapidSparkle','sparkle','twinkle'].includes(visual.effect)
      ?primary:((audienceSeed^Math.floor(Math.max(0,now-visual.startedAt)/(1000/Math.max(.25,visual.rate||1))))&1)?accent:primary;
  const reacting=outputMode==='screen'&&confirmed&&!locallyStopped&&state?.status==='running'&&state.torchEnabled&&liveAudioState;
  if(reacting){
    if(liveAudioState.beatLocked){
      const beat=Math.floor(Math.max(0,now-liveAudioState.beatAt)/liveAudioState.periodMs);
      color=beat%2?accent:primary;
    }
    const brightness=1+liveAudioState.bass/15*.35,accentMix=Math.min(.65,liveAudioState.mid/15*.2+liveAudioState.treble/15*.45),value=Number.parseInt(color.slice(1),16),accentValue=Number.parseInt(accent.slice(1),16);
    color='#'+[16,8,0].map(shift=>{const channel=(value>>shift)&255,target=(accentValue>>shift)&255;return Math.min(255,Math.round((channel+(target-channel)*accentMix)*brightness)).toString(16).padStart(2,'0')}).join('');
  }
  return color;
}
function clearLiveAudioState(){
  liveAudioState=null;
  const color=state?screenColorForFrame(currentServerTime()):'#25c3e8';
  $('#output').style.setProperty('--audience-light-color',color);
  if(outputMode==='screen'&&screenOn)$('#output').style.setProperty('--audience-light-color',color);
}
function selectTorchMode(){if(state?.screenMode){toast('The controller has set every phone to screen output.');return}stopTorch();rememberOutputMode('torch');outputMode='torch';locallyStopped=false;updateModeSwitch();void enableTorch()}
function activateScreen(message='Screen selected.',override=false){torchRequestId++;torchPending=false;const old=stream;stream=null;torchTrack=null;torchActuator.detach();old?.getTracks().forEach(track=>track.stop());outputMode='screen';if(!override&&!state?.screenMode)rememberOutputMode('screen');locallyStopped=false;updateLightControl();updateSyncControls();updateModeSwitch();animate();toast(message)}
function selectScreen(){rememberOutputMode('screen');activateScreen()}
function toggleLight(){if(outputMode==='screen'&&!locallyStopped){stopLocally();return}if(outputMode==='screen'&&locallyStopped){locallyStopped=false;updateSyncControls();animate();toast('Screen light enabled');return}if(torchTrack){stopLocally();return}void enableTorch()}
function selectShowTab(showSettings=false){const settings=showSettings&&confirmed,showTab=$('#show-tab'),settingsTab=$('#settings-tab');$('#audience-settings').classList.toggle('hidden',!settings);$('#output').classList.toggle('settings-dimmed',settings);$('#output').setAttribute('aria-hidden',String(!confirmed||settings));showTab.classList.toggle('selected',!settings);settingsTab.classList.toggle('selected',settings);showTab.setAttribute('aria-selected',String(!settings));settingsTab.setAttribute('aria-selected',String(settings));showTab.tabIndex=settings?-1:0;settingsTab.tabIndex=settings?0:-1;updateAudienceTabPill()}
function updateScreenWakeLock(){const wanted=audienceLifecycle.current.phase==='PERFORMING'&&!showEnded&&!document.hidden&&window.crowdImmersionActive===true;if(!wanted){clearTimeout(wakeLockRetryTimer);const held=wakeLock;wakeLock=null;if(held&&!held.released)void held.release().catch(()=>{});return}if(!navigator.wakeLock?.request||wakeLock||wakeLockPending)return;wakeLockPending=true;navigator.wakeLock.request('screen').then(lock=>{if(audienceLifecycle.current.phase!=='PERFORMING'||showEnded||document.hidden||window.crowdImmersionActive!==true){void lock.release().catch(()=>{});return}wakeLock=lock;lock.addEventListener('release',()=>{if(wakeLock===lock){wakeLock=null;if(audienceLifecycle.current.phase==='PERFORMING'&&!showEnded&&!document.hidden)wakeLockRetryTimer=setTimeout(updateScreenWakeLock,1200)}})}).catch(()=>{}).finally(()=>{wakeLockPending=false})}
function updateLiveGuide(){if(audienceLifecycle.current.phase==='PERFORMING'&&!liveGuideDismissed)$('#live-guide').classList.remove('hidden');updateScreenWakeLock()}
function dismissLiveGuide(){liveGuideDismissed=true;$('#live-guide').classList.add('hidden');try{sessionStorage.setItem(`${storageKey}.guide-dismissed`,'1')}catch{}}
function render(next){
  const previous=state;
  if(!Object.hasOwn(next,'showPlan')&&previous)next={...next,showPlan:previous.showPlan};
  state=next;applyRoomOutputMode(previous,next);updateModeSwitch();renderGroups(state.groups||[]);
  $('#output').style.setProperty('--audience-light-color',screenColorForFrame(currentServerTime()));
  $('#show-name').textContent=state.name;$('#show-code').textContent=state.id;
  const phase=updateLifecycle().phase;
  if(entered&&!confirmed){joinGate.classList.add('hidden');$('#leave').hidden=false;$('#leave').textContent='Hold to leave';updateSyncControls();}
  if(confirmed){joinGate.classList.add('hidden');$('#leave').hidden=false;$('#leave').textContent='Hold to leave';$('#audience-tabs').classList.remove('hidden');selectShowTab($('#settings-tab').getAttribute('aria-selected')==='true');}else if(!entered)$('#leave').hidden=true;
  $('#show-state').textContent=phase==='FINISHED'?(audienceLifecycle.current.finishReason==='participant-left'?'You left the show':'Show ended')
    :phase==='PERFORMING'?'Show is live'
      :phase==='STANDBY'?(state.status==='paused'?'Show paused':'Synced — waiting for the show')
        :entered?syncReadinessMessage():'Waiting to join';
  $('#effect-name').textContent=phase==='PERFORMING'?`${state.effect} · ${state.audience} joined`:outputMode==='screen'?'Screen is off':'Light is off';
  updateLightControl();$('#torch').disabled=!confirmed||phase!=='PERFORMING'||!state.torchEnabled||showEnded;
  const marqueeText=state.marquee&&state.status==='running'?state.marquee:'';
  $('#marquee').textContent=marqueeText;$('#marquee').hidden=!marqueeText;$('#marquee-announcer').textContent=marqueeText;
  if((confirmed&&state.status!=='running'&&previous?.status==='running')||(confirmed&&!state.torchEnabled&&previous?.torchEnabled)||(!confirmed&&torchTrack))turnOutputOff();
  maintainBackgroundProbe();animate();updateLiveGuide();
}
function animate(){
  cancelAnimationFrame(frame);frame=0;
  if(!entered||!state||!audienceLifecycle.canIlluminate){setTorch(false);return}
  const now=currentServerTime(),visualState=showStateAt(state,now,audienceGroupIndex);
  const showActive=audienceLifecycle.canIlluminate&&confirmed&&socketReady&&roomClockReady&&visualState.status==='running'
    &&state.torchEnabled&&!locallyStopped&&!document.hidden&&window.crowdImmersionActive===true;
  const canEmit=outputMode==='screen'||!!torchTrack;
  if(showActive&&canEmit)frame=requestAnimationFrame(animate);
  const wanted=showActive&&canEmit&&(outputMode==='screen'
    ?sampleScreen(visualState,now,audienceSeed,audienceIndex??0,state.audience)
    :sampleTorch(visualState,now,audienceSeed,audienceIndex??0,state.audience));
  const safe=governor(canEmit&&wanted,performance.now(),state.enhancedProtection);
  $('#output').style.setProperty('--audience-light-color',screenColorForFrame(now,visualState));setTorch(safe);
}
async function enableTorch(){
  if(torchPending||!entered||audienceLifecycle.current.phase==='FINISHED')return;
  if(state?.screenMode){activateScreen('The controller set all phones to screen output.',true);return}
  if(!globalThis.isSecureContext||!navigator.mediaDevices?.getUserMedia){activateScreen('Torch access is unavailable here. Using your screen instead.');return}
  outputMode='torch';const request=++torchRequestId;torchPending=true;
  try{
    const nextStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}});
    if(request!==torchRequestId||!entered||showEnded||outputMode!=='torch'){nextStream.getTracks().forEach(track=>track.stop());return}
    const track=nextStream.getVideoTracks()[0],caps=track?.getCapabilities?.();
    if(!track||!caps?.torch){nextStream.getTracks().forEach(track=>track.stop());activateScreen('This browser cannot control its torch. Using your screen instead.');return}
    stream=nextStream;torchTrack=track;torchActuator.attach(track);locallyStopped=false;
    track.addEventListener('ended',()=>{if(track===torchTrack){activateScreen('Torch access ended. Using your screen instead.')}});
    updateLightControl();updateModeSwitch();updateSyncControls();animate();toast('Torch ready. It will respond when the show starts.');
  }catch(error){
    if(request===torchRequestId&&entered&&!showEnded&&outputMode==='torch'){
      stopTorch();activateScreen(error.name==='NotAllowedError'?'Camera permission was denied. Using your screen instead.':'Torch control failed. Using your screen instead.');
    }
  }finally{if(request===torchRequestId)torchPending=false}
}
async function loadRoom(){
  const request=++roomLookupRequest;roomAvailable=false;$('#join').disabled=true;
  if(!/^\d{6}$/.test(roomCode)){
    finishParticipation('unavailable');$('#finished-message').textContent='This link does not contain a valid six-digit room code.';setConnection('unavailable');return;
  }
  try{
    const response=await fetch(`/api/rooms/${encodeURIComponent(roomCode)}`,{cache:'no-store'});
    if(request!==roomLookupRequest)return;
    if(!response.ok){
      finishParticipation('unavailable');$('#finished-message').textContent='This room may have ended or expired. Ask the controller for a new code.';setConnection('unavailable');return;
    }
    const data=await response.json();
    if(request!==roomLookupRequest)return;
    if(typeof data.room?.instance!=='string'||!data.room.instance||!Number.isSafeInteger(data.room.epoch)||!Number.isSafeInteger(data.room.sequence)){
      finishParticipation('unavailable');$('#finished-message').textContent='The room could not be verified. Ask the controller for a new code.';setConnection('unavailable');return;
    }
    stateGate=createAudienceStateGate(roomCode,data.room.instance,{epoch:data.room.epoch,sequence:data.room.sequence});
    roomAvailable=true;$('#leave-status').textContent='';$('#audience-controls').classList.remove('hidden');joinGate.classList.remove('hidden');$('#join').disabled=!$('#consent').checked;
    $('#show-name').textContent=data.room.name;$('#show-code').textContent=data.room.id;setConnection(false);
  }catch{
    if(request!==roomLookupRequest)return;
    finishParticipation('unavailable');$('#finished-message').textContent='LightSync could not be reached. Check your connection and try again.';
    $('#finished-retry').classList.remove('hidden');setConnection('unavailable');
  }
}
function connect(){
  clearLiveAudioState();clearTimeout(reconnectTimer);clearTimeout(welcomeTimeout);activeClockConnectionId=clockProbeTracker.beginConnection();roomClockSamples=[];controllerClockSamples=[];roomClockReady=false;joinPending=false;backgroundRoomProbeId='';clearTimeout(backgroundRoomProbeTimeout);backgroundRoomProbeTimeout=0;socketReady=false;setConnection(false);updateLifecycle();updateSyncControls();const scheme=location.protocol==='https:'?'wss:':'ws:';socket=new WebSocket(`${scheme}//${location.host}/ws`);let welcomeReceived=false;
  socket.addEventListener('open',event=>{if(socket!==event.target)return;let reconnectToken='';try{reconnectToken=sessionStorage.getItem(`${storageKey}.reconnect`)||''}catch{}send({type:'hello',role:'audience',room:roomCode,reconnectToken});socketReady=true;updateLifecycle();welcomeTimeout=setTimeout(()=>{if(socket===event.target&&!welcomeReceived)event.target.close(4000,'Welcome timed out')},8000);maintainBackgroundProbe()});
  socket.addEventListener('message',event=>{
    if(socket!==event.target)return;
    let msg;try{msg=JSON.parse(event.data)}catch{return}
    if(msg.type==='welcome'){
      const accepted=dispatchAudienceStateMessage(msg,stateGate,message=>{welcomeReceived=true;socketReady=true;clearTimeout(welcomeTimeout);welcomeTimeout=0;clearTimeout(reconnectStableTimer);reconnectStableTimer=setTimeout(()=>{if(socket===event.target&&socketReady)reconnectAttempts=0},15_000);setConnection(true);serverOffset=msg.serverNow-performance.now();confirmed=typeof msg.audienceIndex==='number';audienceGroupIndex=Number.isSafeInteger(msg.groupIndex)?msg.groupIndex:null;if(confirmed){initialGroupConfirmed=true;groupUpdatePending=false;audienceIndex=msg.audienceIndex;audienceSeed=msg.audienceSeed||1;selectedGroupIndex=audienceGroupIndex}},render);if(!accepted)return;startClockProbe();
    }else if(msg.type==='sync'){
      receiveClockSample(msg)
    }else if(msg.type==='controller-pong'){
      receiveControllerSample(msg)
    }else if(msg.type==='joined'){
      const accepted=dispatchAudienceStateMessage(msg,stateGate,message=>{confirmed=true;initialGroupConfirmed=true;joinPending=false;audienceGroupIndex=Number.isSafeInteger(msg.groupIndex)?msg.groupIndex:null;selectedGroupIndex=audienceGroupIndex;audienceIndex=message.state.audience-1},render);if(!accepted)return;try{if(typeof msg.reconnectToken==='string')sessionStorage.setItem(`${storageKey}.reconnect`,msg.reconnectToken)}catch{}$('#leave').hidden=false;$('#leave').textContent='Hold to leave';
    }else if(msg.type==='group-updated'){
      if(!confirmed||!Number.isSafeInteger(msg.groupIndex)||!state?.groups?.some(group=>group.index===msg.groupIndex))return;
      audienceGroupIndex=msg.groupIndex;selectedGroupIndex=msg.groupIndex;groupUpdatePending=false;
      setButtonProgress($('#confirm-settings-section'),false,true);
      try{if(typeof msg.reconnectToken==='string')sessionStorage.setItem(`${storageKey}.reconnect`,msg.reconnectToken)}catch{}
      renderGroups(state.groups||[]);toast(`Section changed to ${state.groups.find(group=>group.index===msg.groupIndex).name}`);
    }else if(msg.type==='ended'){
      finishParticipation('operator-ended');$('#show-state').textContent='Show ended';$('#effect-name').textContent='This room has closed';$('#join').disabled=true;setConnection('ended');
    }else if(msg.type==='live-audio-stop'){
      if(Number.isSafeInteger(msg.sequence)&&msg.sequence>lastLiveAudioSequence){lastLiveAudioSequence=msg.sequence;clearLiveAudioState()}
    }else if(msg.type==='live-audio'){
      const now=currentServerTime();
      if(Number.isSafeInteger(msg.sequence)&&msg.sequence>lastLiveAudioSequence&&Number.isSafeInteger(msg.bass)&&msg.bass>=0&&msg.bass<=15
        &&Number.isSafeInteger(msg.mid)&&msg.mid>=0&&msg.mid<=15&&Number.isSafeInteger(msg.treble)&&msg.treble>=0&&msg.treble<=15
        &&Number.isSafeInteger(msg.periodMs)&&msg.periodMs>=333&&msg.periodMs<=1500&&Number.isFinite(msg.beatAt)&&typeof msg.beatLocked==='boolean'
        &&Number.isFinite(msg.updatedAt)&&Math.abs(now-msg.updatedAt)<=1500&&state?.status==='running'){
        lastLiveAudioSequence=msg.sequence;liveAudioState={bass:msg.bass,mid:msg.mid,treble:msg.treble,periodMs:msg.periodMs,beatAt:msg.beatAt,beatLocked:msg.beatLocked};
        $('#output').style.setProperty('--audience-light-color',screenColorForFrame(now));
      }
    }else if(msg.state){
      const accepted=dispatchAudienceStateMessage(msg,stateGate,null,render);
      if(accepted&&msg.state.status!=='running')clearLiveAudioState();
    }else if(msg.type==='error'){
      if(groupUpdatePending){groupUpdatePending=false;selectedGroupIndex=audienceGroupIndex;setButtonProgress($('#confirm-settings-section'),false);updateSectionControls()}
      toast(msg.message);
    }else if(msg.type==='full'){
      toast('This show has reached its audience limit');finishParticipation('unavailable');$('#finished-message').textContent='This show has reached its participant limit.';setConnection('full');
    }
  });
  socket.addEventListener('close',event=>{if(socket!==event.target)return;socketReady=false;groupUpdatePending=false;setButtonProgress($('#confirm-settings-section'),false);if(confirmed)selectedGroupIndex=audienceGroupIndex;clockProbeTracker.endConnection(activeClockConnectionId);roomClockReady=false;joinPending=false;clearTimeout(welcomeTimeout);welcomeTimeout=0;clearTimeout(reconnectStableTimer);reconnectStableTimer=0;clearTimeout(clockProbeTimer);clockProbeTimer=0;clockProbe=null;clearInterval(backgroundProbeTimer);backgroundProbeTimer=0;clearTimeout(backgroundRoomProbeTimeout);backgroundRoomProbeTimeout=0;backgroundRoomProbeId='';backgroundControllerProbe=null;clearLiveAudioState();if(event.code===1008){finishParticipation('unavailable');$('#finished-message').textContent=event.reason==='Room full'?'This show has reached its participant limit.':'This room has ended or is no longer available.';$('#effect-name').textContent=event.reason||'This room has ended or reached capacity';setConnection(event.reason==='Room full'?'full':'unavailable')}else{updateLifecycle();turnOutputOff();setConnection(showEnded?'ended':false)}updateSectionControls();updateClockReadout(showEnded?'This room has closed.':'Reconnecting to room clock…');if(entered&&!showEnded)scheduleAudienceReconnect();});
  socket.addEventListener('error',event=>{if(socket===event.target)socket.close()});
}
$('#consent').addEventListener('change',event=>$('#join').disabled=!event.target.checked||!roomAvailable||showEnded);$('#join').addEventListener('click',()=>{if(!$('#consent').checked||!roomAvailable||showEnded)return;if(audienceLifecycle.current.phase==='FINISHED'){const previous=audienceLifecycle.current;displayLifecycle(previous,audienceLifecycle.reset())}joinGate.classList.add('hidden');$('#output-choice-gate').classList.remove('hidden')});$('#decline-consent').addEventListener('click',()=>{joinGate.classList.add('hidden');$('#declined-gate').classList.remove('hidden')});$('#change-decision').addEventListener('click',()=>{$('#declined-gate').classList.add('hidden');joinGate.classList.remove('hidden')});$('#back-to-consent').addEventListener('click',()=>{$('#output-choice-gate').classList.add('hidden');joinGate.classList.remove('hidden')});$('#confirm-audience-section').addEventListener('click',()=>{if(!state?.groups?.some(group=>group.index===selectedGroupIndex))return;initialGroupConfirmed=true;updateSyncControls()});$('#confirm-settings-section').addEventListener('click',()=>{if(!confirmed||!socketReady||groupUpdatePending||!state?.groups?.some(group=>group.index===selectedGroupIndex)||selectedGroupIndex===audienceGroupIndex)return;groupUpdatePending=true;updateSectionControls();if(!send({type:'set-group',groupIndex:selectedGroupIndex})){groupUpdatePending=false;selectedGroupIndex=audienceGroupIndex;setButtonProgress($('#confirm-settings-section'),false);updateSectionControls();toast('Connection lost. Reconnecting before changing your section.')}});$('#confirm-settings-section').addEventListener('click',()=>{if(confirmed&&socketReady&&!groupUpdatePending&&state?.groups?.some(group=>group.index===selectedGroupIndex)&&selectedGroupIndex!==audienceGroupIndex)setButtonProgress($('#confirm-settings-section'),true)},true);async function beginJoining(mode){if(!roomAvailable||showEnded||entered)return;if(audienceLifecycle.current.phase==='FINISHED'){const previous=audienceLifecycle.current;displayLifecycle(previous,audienceLifecycle.reset())}$('#audience-controls').classList.remove('hidden');const attempt=++joinAttemptId;$('#output-choice-gate').classList.add('hidden');entered=true;outputMode=mode;locallyStopped=false;$('#leave-status').textContent='';$('#leave').hidden=false;$('#leave').textContent='Hold to leave';$('#show-state').textContent='Aligning in the background';updateLifecycle();if(mode==='screen')selectScreen();else await enableTorch();if(!entered||joinAttemptId!==attempt)return;connect()}$('#join-screen').addEventListener('click',()=>{void beginJoining('screen')});$('#join-torch').addEventListener('click',()=>{void beginJoining('torch')});
$('#torch').addEventListener('click',toggleLight);$('#mode-screen').addEventListener('click',selectScreen);$('#mode-torch').addEventListener('click',selectTorchMode);$('#show-tab').addEventListener('click',()=>selectShowTab(false));$('#settings-tab').addEventListener('click',()=>selectShowTab(true));$('#audience-tabs').addEventListener('keydown',event=>{const tabs=[...$('#audience-tabs').querySelectorAll('[role=tab]')],current=tabs.indexOf(event.target);if(current<0||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(current+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[next].focus();selectShowTab(next===1)});
$('#dismiss-guide').addEventListener('click',dismissLiveGuide);$('#guide-settings').addEventListener('click',()=>{dismissLiveGuide();selectShowTab(true)});

const leaveButton=$('#leave');
bindHoldToConfirm(leaveButton,leaveHold,{canStart:()=>entered,windowTarget:window});
function returnToRoom(){
  const reason=audienceLifecycle.current.finishReason;
  if(!canReturnToAudienceRoom(reason,roomAvailable))return;
  const previous=audienceLifecycle.current;displayLifecycle(previous,audienceLifecycle.reset());
  showEnded=false;roomAvailable=false;$('#audience-controls').classList.remove('hidden');
  $('#leave').hidden=true;$('#consent').checked=false;$('#join').disabled=true;
  $('#join-gate').classList.add('hidden');selectShowTab(false);
  $('#show-state').textContent='Checking whether this room is still open';
  $('#leave-status').textContent=reason==='participant-left'?'Checking whether the room is still open.':'';
  void loadRoom();
}
$('#finished-retry').addEventListener('click',returnToRoom);

updateLifecycle();void loadRoom();
document.addEventListener('visibilitychange',()=>{if(document.hidden){leaveHold.cancel();governor(false,performance.now(),state?.enhancedProtection??true);setTorch(false)}else if(entered&&socket?.readyState===WebSocket.OPEN){if(!confirmed)startClockProbe();else sendBackgroundControllerPing()}maintainBackgroundProbe();animate();updateScreenWakeLock()});
window.addEventListener('pagehide',()=>finishParticipation('page-closed'));
window.addEventListener('pageshow',event=>{if(!event.persisted||audienceLifecycle.current.finishReason!=='page-closed')return;const previous=audienceLifecycle.current;displayLifecycle(previous,audienceLifecycle.reset());showEnded=false;$('#audience-controls').classList.remove('hidden');joinGate.classList.remove('hidden');$('#consent').checked=false;$('#join').disabled=!roomAvailable;$('#show-state').textContent='Waiting to join'});
window.addEventListener('crowdsync:immersion',event=>{if(event.detail?.active===false)stopTorch();updateSyncControls();updateScreenWakeLock();animate()});
