(() => {
 'use strict';
 window.installOfflineLegion=req=>{
  // Phục hồi điều khiển, nhân vật trợ chiến và thú cưng từ mô-đun gốc.
  const revision='legion-party-defeat-20261002-v9-localbattle';
  const World=req(5).default,Names=req(0),Notify=req(3).default,UI=req(1).default,
   Group=req(228).MonsterGroup,Battle=req(251).default,Skill=req(57).default,
   Legion=req(256).default,LegionProxy=req(221).default,MC=req(12).ModelConst,
   BC=req(61).default,Rules=req(4).default,Player=req(56).default;
  const proxy=()=>Notify.getProxy(Names.ModName.Legion,Names.ProxyType.Legion);
  const members=()=>World.myPlayer?.legionList||[];


  const nativeHasLegion=Player.prototype.checkIsHasLegionTem;
  if(nativeHasLegion&&!nativeHasLegion.__offlineLocalBattle){
   const local=function(){return false;};
   Object.defineProperty(local,'__offlineLocalBattle',{value:true});
   Player.prototype.checkIsHasLegionTem=local;
  }


  let formation={ids:[],activeId:0,ready:true};
  function remember(state){
   const live=state?.state,liveId=live?.activeId;
   const row=live?.formations?.[liveId]??live?.formations?.[String(liveId)];
   formation={ids:Array.isArray(row)?row.filter(id=>Number.isInteger(id)&&id>0):[],activeId:liveId||0,ready:state?.ready!==false};
  }

  function panelMemberIds(){
   const data=proxy().LegionData,list=data.legoinList||[];
   const legion=list.find(item=>item.battle)||list[0];
   if(!legion)return [];
   return (data.legoinActorList||[]).filter(actor=>(actor.legionIds||[]).includes(legion.legionId)).map(actor=>actor.actorId);
  }
  function battleMemberIds(){return formation.ids.length?formation.ids:panelMemberIds();}

  const Mission=req(64).default,nativeAccept=Mission.doAcceptMissionMsg;
  Mission.doAcceptMissionMsg=function(player,npc,mission){
   if([9856,9857].includes(mission?.getId())&&(player?.isInTeam?.()||members().length)){
    req(15).Tips.show("Thử thách này chỉ dành cho người chơi đơn");return Promise.resolve(false);
   }
   return nativeAccept.apply(this,arguments);
  };
  const nativeClone=Legion.prototype.cloneLegion;
  Legion.prototype.cloneLegion=function(){
   const clone=nativeClone.call(this);
   const fields='autoSkillID_Initiative hpMax mpMax name sex race job vipLevel vipLevel2 status level2 speed atkMin atkMax atk_time atk_str atk_agi atk_magic def_str def_agi def_magic dodge hitrate hitMagic critical forceHit wil tough block brkArmor magic_penetration insight def_field back magic_back life_absorption mana_absorption heal_recovery mana_recovery recovery keepout_atk_time ignore_back ignore_magic_back ignore_block ignore_insight ignore_wil ignore_touch ignoreCritical criticalDmg atk_str_range atk_str_nearby atk_agi_range atk_agi_nearby def_str_range def_str_nearby def_agi_range def_agi_nearby argo exp_up expExpireTime';
   for(const key of fields.split(' '))if(key in this)clone[key]=this[key];
   clone.fightPowerList=this.fightPowerList?.map(row=>[...row]);
   clone.itemSetData=[...(this.itemSetData||[])];
   if(this._obj)clone._obj={...this._obj};
   clone.autoSkillID=[...(this.autoSkillID||[])];
   clone._offlineLegionActorId=this.id;
   // A fresh full pet record is delivered after every battle. The pet's own
   // native skill/attribute implementation is retained during this fight.
   clone.pet=this.getPet();
   return clone;
  };
  function refreshModels(){
   const data=proxy().playLegionDataMap;
   for(const vo of members()){
    const model=data[vo.id];if(!model?.bag)continue;
    model._offlineLegionActorId=model.id;model.updateIcon();
    for(const key of ['icon1','icon2','icon3'])vo[key]=model[key];
   }
  }
  const parseActors=LegionProxy.prototype.onLegionActorlistMsg;
  LegionProxy.prototype.onLegionActorlistMsg=function(...args){const result=parseActors.apply(this,args);refreshModels();return result;};
  const changeMembers=LegionProxy.prototype.onLegionChangeMsg;
  LegionProxy.prototype.onLegionChangeMsg=function(...args){const result=changeMembers.apply(this,args);refreshModels();return result;};
  const LegionMain=req(1464).default,initWindow=LegionMain.prototype.onInit;
  LegionMain.prototype.onInit=function(...args){
   const result=initWindow.apply(this,args),heads=this._view.listHead,scroller=heads.parent;
   // The recorded skin reserves room for three portraits. Fit all four in the
   // same header so the last slot remains visible and tappable without scrolling.
   scroller.scaleX=scroller.scaleY=.73;scroller.width=620;scroller.height=215;scroller.y=153;
   heads.layout.gap=15;
   return result;
  };
  const list=Group.getLocalBattlePlayerList;
  Group.getLocalBattlePlayerList=function(player,group){
    const fighters=list.call(this,player,group);
    if(fighters&&player===World.myPlayer)for(const fighter of fighters)if(fighter){fighter.formationSkill=fighter.type===3?player.formationSkill:null;}
    if(!fighters||player!==World.myPlayer)return fighters;
   const ids=battleMemberIds();
   if(!ids.length)return fighters;
   const data=proxy().playLegionDataMap,positions=[23,27,29,21,31,33].filter(pos=>pos<BC.MAX_POS);
   for(const id of ids){
    const source=data[id];
    if(!source?.bag)throw Error("Chưa tải dữ liệu thành viên. Hãy mở lại bảng Quân đoàn.");
    const position=positions.find(pos=>!fighters[pos]&&!fighters[pos-1]);
    if(position===undefined)throw Error("Đội hình chiến đấu đã hết chỗ cho thành viên quân đoàn.");
    const actor=source.cloneLegion();actor.formationSkill=player.formationSkill;actor.position=position;actor.ownerid=player.id;fighters[position]=actor;
    const pet=actor.getPet();
    if(pet&&pet.hp>0){
     pet.formationSkill=null;pet.ownerVo=actor;pet.position=position-1;pet._offlineLegionPetOwner=actor.id;pet.ownerid=actor.id;
     try{Object.defineProperty(pet,'owner',{configurable:true,get(){return actor;}});}catch(error){}
     fighters[pet.position]=pet;
    }
   }
   return fighters;
  };
  const enterBattle=World.toBattle;let preparing=false;
  if(typeof enterBattle==='function')World.toBattle=async function(...args){


   if(req(54).default.ins.isFight)return enterBattle.apply(this,args);
   if(preparing)return false;
   preparing=true;const player=World.myPlayer;
   try{

    const response=await Promise.race([
      req(35).default.sendProtoAsync(new (req(22).Message)(90017)),
      new Promise(resolve=>setTimeout(()=>resolve(null),1200))
    ]);
    if(!response){formation={ids:panelMemberIds(),activeId:0,ready:true};return await enterBattle.apply(this,args);}
    const state=JSON.parse(response.getString());
    if(World.myPlayer!==player||state.role!==player.id)return false;
    remember(state);
    if(!state.ready&&formation.ids.length)throw Error("Hãy kết thúc trận đấu trước.");
    return await enterBattle.apply(this,args);
   }catch(error){UI.alertMessage(error.message);return false;}
   finally{preparing=false;}
  };
  function plan(values){return {position:0,readByte(){return values[this.position++];},readShort(){return (values[this.position++]<<8)|values[this.position++];}};}
  const logic=Battle.prototype.logicRound;
  const petAI=Battle.prototype.doPetAI;
  if(petAI)Battle.prototype.doPetAI=function(pet,...args){
   // An explicit pet order (including wait or a skill with insufficient mana)
   // must not fall through into a different AI action after doPlayerPlan.
   if(pet?._offlineLegionPetOwner&&this.getPlanData(pet.position)!=null)return false;
   return petAI.call(this,pet,...args);
  };
  Battle.prototype.logicRound=function(...args){
   for(const actor of this.playerList||[]){
    if(!actor?._offlineLegionActorId||actor.hp<=0)continue;
    // Native controls already submit manual and auto-fight orders for members.
    // Supply a fallback only when no order exists, preserving its chosen target.
    if(this.getPlanData(actor.position)!=null)continue;
    const skill=actor.getSkillByID(actor.autoSkillID_Initiative),active=skill?.type===Rules.SKILL_TYPE_ACTIVE&&Skill.isCanUse(actor,skill,null),
     target=this.searchAICursor(actor,active?skill.area:Rules.SKILL_AREA_ENEMY_SINGLE);
    this.setPlan(actor.position,active?plan([BC.PLAN_USE_SKILL,target,skill.id>>8,skill.id&255]):plan([BC.PLAN_ATTACK,target]));
   }
   return logic.apply(this,args);
  };
  // Army actions are calculated by the preserved engine. Persist the resulting
  // member and pet vitals alongside the existing local battle session token.
  function battleResult(){
   const battle=req(54).default.ins.battle;
   return (battle?.playerList||[]).filter(a=>a?._offlineLegionActorId).map(a=>{
    const pet=(battle.playerList||[]).find(p=>p?._offlineLegionPetOwner===a.id);
    return {id:a.id,hp:a.hp,mp:a.mp,...(pet?{petHP:pet.hp,petMP:pet.mp}:{})};
   });
  }
  const statKeys='STR CON AGI ILT WIS HPMAX MPMAX SPEED ATK_TYPE LEFT_WEAPON_TYPE RIGHT_WEAPON_TYPE LEFT_ATK_MIN RIGHT_ATK_MIN ATK_MIN LEFT_ATK_MAX RIGHT_ATK_MAX ATK_MAX LEFT_ATK_TIME RIGHT_ATK_TIME ATK_TIME ATK_STR ATK_AGI ATK_MAGIC ATK_STR_NEARBY ATK_STR_RANGE ATK_AGI_NEARBY ATK_AGI_RANGE DEF_STR DEF_STR_RANGE DEF_STR_NEARBY DEF_AGI_RANGE DEF_AGI_NEARBY DEF_AGI DEF_MAGIC DODGE HIT_RATE HIT_MAGIC CRITICAL FORCE_HIT EXP_UP WIL TOUGH BLOCK BRK_ARMOR MAGIC_PENETRATION INSIGHT DEF_FIELD BACK MAGIC_BACK LIFE_ABSORPTION MANA_ABSORPTION HEAL_RECOVERY MANA_RECOVERY IGNORE_BACK IGNORE_MAGIC_BACK IGNORE_BLOCK IGNORE_INSIGHT IGNORE_WIL IGNORE_TOUCH IGNORE_CRITICAL KEEPOUT_ATK_TIME CRITICAL_DAMAGE RECOVERY ARGO BACK_MAX'.split(' ');
  const powerIds=[...new Set(Object.entries(Rules).filter(([key,value])=>key.startsWith('POWER_')&&Number.isInteger(value)&&value>0).map(([,value])=>value))].sort((a,b)=>a-b);
  function auditRole(p){
   if(!p?.bag)return null;
   const powers=method=>powerIds.map(id=>[id,method(id)]).filter(([,value])=>value!==0);
   return {id:p.id,vip:p.getVipLevel2(),stats:Object.fromEntries(statKeys.map(key=>[key,p.get(MC[key])])),equipmentPowers:powers(id=>p.getBagEquipPowerValue(id)),passivePowers:powers(id=>p.getSkillPowerValue(Rules.SKILL_TYPE_PASSIVE,id)),featurePowers:powers(id=>p.getPower(id)),autoSkills:[...(p.autoSkillID||[])],initiativeSkill:p.autoSkillID_Initiative,skills:p.skillList.map(s=>Object.fromEntries(Object.entries(s).filter(([,v])=>['number','string','boolean'].includes(typeof v)))).sort((a,b)=>a.id-b.id)};
  }
  function audit(){return {current:auditRole(World.myPlayer),members:battleMemberIds().map(id=>{const model=proxy().playLegionDataMap[id];return {id,loaded:auditRole(model),battle:model?.bag?auditRole(model.cloneLegion()):null};})};}
  // Bảng quân đoàn độc lập, dùng nguyên giao thức và dữ liệu đội hình gốc.
  const dialog=document.createElement('dialog');dialog.id='legion-dialog';dialog.setAttribute('aria-label','Quân đoàn');
  const style=document.createElement('style');style.textContent=`
  #legion-dialog{box-sizing:border-box;width:min(96vw,480px);max-height:92vh;max-height:92dvh;margin:auto;padding:0;border:2px solid #9f875a;border-radius:8px;background:#25283d;color:#e7f2fa;font:16px/1.5 system-ui;overflow:hidden}
  #legion-dialog::backdrop{background:#0009}#legion-dialog header{position:relative;display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #867145;background:#202439}
  #legion-dialog h2{position:static;margin:0;font-size:20px;color:#e4cf8e}#legion-dialog button,#legion-dialog select{font:inherit;min-height:44px;border:1px solid #8c7958;border-radius:5px;background:#34394f;color:#f4e6c5;padding:8px 12px;touch-action:manipulation;white-space:normal}
  #legion-dialog button:disabled{opacity:.5}#legion-dialog .legion-body{padding:14px;overflow:auto;max-height:calc(92dvh - 80px);overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch}
  #legion-dialog .legion-toolbar{display:flex;gap:10px;margin-bottom:12px}#legion-dialog select{flex:1;min-width:0}#legion-dialog .legion-slots{display:grid;grid-template-columns:1fr 1fr;gap:10px}#legion-dialog .legion-slot{min-height:76px;text-align:left}
  #legion-dialog .legion-selected{border-color:#e1c675;background:#4b4534}#legion-dialog .legion-roster{display:grid;gap:8px}#legion-dialog p{margin:10px 0;font-size:14px}#legion-dialog h3{margin:16px 0 8px;font-size:16px}#legion-dialog [role=status]{color:#e4cf8e;min-height:22px}
  `;document.head.append(style);
  const header=document.createElement('header'),title=document.createElement('h2'),close=document.createElement('button');title.textContent='Quân đoàn';close.textContent='Đóng';header.append(title,close);
  const body=document.createElement('section');body.className='legion-body';dialog.append(header,body);document.body.append(dialog);
  let state=null,selected=1,busy=false,owner=0,generation=0;
  close.onclick=()=>{generation++;dialog.close();};dialog.addEventListener('click',e=>{if(e.target===dialog){generation++;dialog.close();}});
  const message=req(22).Message,network=req(35).default;
  const make=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  function render(error=''){
   body.replaceChildren();if(!state)return;
   const toolbar=make('div');toolbar.className='legion-toolbar';const select=make('select');select.setAttribute('aria-label','Đội hình quân đoàn');
   for(const row of state.legionInfos){const option=make('option','Quân đoàn '+row.legionId+(row.battle?' · Xuất chiến':''));option.value=row.legionId;select.append(option);}select.value=String(selected);select.disabled=busy;
   select.onchange=()=>{selected=Number(select.value);render();};const battle=make('button',state.state.activeId===selected?'Đang xuất chiến':'Xuất chiến');battle.disabled=busy||!state.ready||state.state.activeId===selected;battle.onclick=()=>change(31055,{legionId:selected});toolbar.append(select,battle);body.append(toolbar);
   const roster=new Map(state.actorInfos.map(r=>[r.actorId,r])),slots=state.state.formations[selected]||[],grid=make('div');grid.className='legion-slots';
   slots.forEach((id,index)=>{const actor=roster.get(id),button=make('button',actor?actor.name+' · Cấp '+actor.level+' — Đưa ra':'Ô '+(index+1)+' · Trống');button.className='legion-slot'+(actor?' legion-selected':'');button.disabled=busy||!state.ready||!actor;button.onclick=()=>change(31053,{type:2,legionId:selected,index:index+1});grid.append(button);});body.append(grid);
   body.append(make('h3','Nhân vật cùng tài khoản'));const list=make('div');list.className='legion-roster';const free=slots.indexOf(0);
   if(!state.actorInfos.length)list.append(make('p','Chưa có nhân vật trợ chiến. Các nhân vật khác trong cùng tài khoản sẽ xuất hiện tại đây.'));
   for(const actor of state.actorInfos){const used=slots.includes(actor.actorId),button=make('button',actor.name+' · Cấp '+actor.level+(used?' · Đã vào đội':' · Thêm vào đội'));button.disabled=busy||!state.ready||used||free<0;button.onclick=()=>change(31053,{type:1,legionId:selected,index:free+1,actorId:actor.actorId});list.append(button);}body.append(list);
   body.append(make('p','Mỗi đội hình có tối đa 4 nhân vật trợ chiến. Trang bị, kỹ năng và thú cưng được lấy theo từng nhân vật.'));
   const status=make('p',error||(busy?'Đang lưu…':!state.ready?'Kết thúc trận đấu trước khi chỉnh đội hình.':'Đội hình được lưu cùng tài khoản.'));status.setAttribute('role','status');body.append(status);
  }
  async function refresh(){
   const current=World.myPlayer?.id,version=generation,response=await network.sendProtoAsync(new message(90017));
   if(!response)throw Error('Chưa tải được quân đoàn.');const next=JSON.parse(response.getString());
   if(!dialog.open||generation!==version||World.myPlayer?.id!==current||next.role!==current)return false;
   state=next;owner=current;remember(next);if(!state.legionInfos.some(r=>r.legionId===selected))selected=state.state.activeId;render();return true;
  }
  async function change(type,value){
   if(busy||owner!==World.myPlayer?.id||!state?.ready)return;busy=true;render();const version=generation;let failure='';
   try{const request=new message(type);Object.assign(request.proto,value);await network.sendProtoAsync(request,undefined,type+1);if(version===generation&&dialog.open)await refresh();}
   catch(error){failure=error.message||String(error);}
   finally{busy=false;if(version===generation&&dialog.open)render(failure);}
  }
  async function open(){
   if(!World.myPlayer?.id)return;generation++;busy=false;state=null;selected=0;document.getElementById('offline-panel').classList.remove('open');body.replaceChildren(make('p','Đang tải quân đoàn…'));dialog.showModal();
   try{await refresh();}catch(error){body.replaceChildren(make('p',error.message||String(error)));}
  }
  document.getElementById('legion-open').onclick=open;
  const info=req(10).GameText;
  info.LEGION_DESC1="Quân đoàn gồm nhân vật hiện tại và tối đa 4 nhân vật trợ chiến cùng tài khoản. Có 3 đội hình, không giới hạn cấp. Chọn nhân vật để thêm, chọn ô để đưa ra, chọn Xuất chiến để đổi đội hình. Mỗi nhân vật dùng trang bị, kỹ năng, thiên phú và thú cưng riêng. Sau trận, các thành viên và thú cưng được hồi đầy HP/MP theo cơ chế cũ. Chưa có tỷ lệ chia kinh nghiệm gốc; nhân vật trợ chiến chưa nhận kinh nghiệm hoặc vật phẩm.";
  return {revision,battleResult,audit,snapshot(){return {revision,members:battleMemberIds().map(id=>({id,loaded:!!proxy().playLegionDataMap[id]?.bag})),ready:formation.ready,battleActors:battleResult()};}};
 };
})();
