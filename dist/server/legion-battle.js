// Chỉ lấy nhân vật trợ chiến thuộc cùng tài khoản lưu; không cần phiên online riêng.
export function selectedLegion(save, role) {
  const formations=role.legion?.formations,active=role.legion?.activeId;
  const id=[1,2,3].includes(active)?active:1;
  const ids=Array.isArray(formations?.[id])?formations[id].slice(0,4):[];
  const seen=new Set([role.id]),members=[role];
  for(const id of ids){
    if(!id)continue;
    const member=save.characters?.find(r=>r.id===id&&r.accountId===role.accountId);
    if(!member||seen.has(id))throw Object.assign(Error('Đội hình quân đoàn không hợp lệ.'),{code:'invalid_legion',status:409});
    seen.add(id);members.push(member);
  }
  return members;
}

export function legionFence(team){
  return {sql:` AND EXISTS (SELECT 1 FROM game_saves saved, json_each(saved.save_json,'$.characters') hero
    WHERE saved.user_id=? AND json_extract(hero.value,'$.id')=?
    AND coalesce(json_extract(hero.value,'$.legion'),'null')=json(?))`,
    values:[team.players[0].user_id,team.players[0].role_id,team.legionState]};
}

// Ghi tiến độ/vật phẩm nhiều nhân vật trong một phiên bản tài khoản, không tách giao dịch.
export async function recoverLegion(db,participants,actors,writes){
 const out=[];
 for(const owner of participants){
  const before=writes.find(w=>w.playerId===owner.id);
  const row=before??await db.prepare('SELECT revision,save_json AS saveJson FROM game_saves WHERE user_id=?').bind(owner.user_id).first();
  const save=JSON.parse(row.saveJson),extra=[...(before?.roles??[])];let changed=!!before;
  for(const roleId of owner.legionRoleIds??[]){
   if(roleId===owner.role_id)continue;
   const role=save.characters.find(r=>r.id===roleId);if(!role)throw Error('Thiếu nhân vật trợ chiến khi lưu kết quả.');
   let receipt=extra.find(r=>r.roleId===roleId);if(!receipt){receipt={roleId,items:[],progress:[]};extra.push(receipt);}
   const set=(path,target,key,value)=>{if(value===undefined||target[key]===value)return;receipt.progress.push({path,...(target[key]===undefined?{}:{before:target[key]}),after:value});target[key]=value;changed=true;};
   const hero=actors.find(a=>a.controllerId===owner.id&&a.roleId===roleId&&a.modelType===3);
   if(hero){set(['hp'],role,'hp',hero.maxHp);set(['mp'],role,'mp',hero.maxMp);}
   const petActor=actors.find(a=>a.controllerId===owner.id&&a.roleId===roleId&&a.modelType===4);
   const index=role.inventory.findIndex(i=>i.slot===1&&i.pet?.uid===petActor?.petUid);
   if(index>=0&&petActor){const pet=role.inventory[index].pet;set(['inventory',String(index),'pet','hp'],pet,'hp',petActor.maxHp);set(['inventory',String(index),'pet','mp'],pet,'mp',petActor.maxMp);}
  }
  if(changed)out.push({playerId:owner.id,userId:owner.user_id,roleId:owner.role_id,revision:row.revision,
   saveJson:JSON.stringify(save),items:before?.items??[],progress:before?.progress??[],roles:extra.filter(r=>r.items.length||r.progress.length)});
 }
 return out;
}

// Chỉ khóa dữ liệu chiến đấu; nhật ký nhiệm vụ và thời gian chơi vẫn cập nhật được.
export const combatFields=['id','accountId','createdAt','level','level2','baseStats','attributePoints','hp','mp','inventory',
 'skills','autoSkillIds','initiativeSkillId','characterFeatures','formations','activeFormation','legion',
 'titleId','activeTitleId','activeTitle','selectedTitleId','importedTitle','importedSkillDefinitions',
 'importedRolePowers','importedCombatModifiers','vipLevel2','nativeVipMembership','boxCandyBuff'];
const combatJson=alias=>'json_array('+combatFields.map(field=>`json_extract(${alias},'$.${field}')`).join(',')+')';
export const legionSaveGuard=`NOT EXISTS (
 SELECT 1 FROM game_battle_members member JOIN game_battle_matches battle ON battle.id=member.match_id,
 json_each(battle.state_json,'$.teams') team,json_each(team.value,'$.players') controller,
 json_each(coalesce(json_extract(team.value,'$.legionRoleIds'),
   json_array(json_extract(controller.value,'$.role_id')))) selected
 WHERE member.user_id=? AND battle.status='active' AND battle.expires_at>?
 AND json_extract(controller.value,'$.id')=member.player_id
 AND NOT EXISTS (SELECT 1 FROM json_each(?,'$.characters') incoming,
 game_saves saved,json_each(saved.save_json,'$.characters') prior
 WHERE saved.user_id=member.user_id AND json_extract(prior.value,'$.id')=selected.value
 AND json_extract(incoming.value,'$.id')=selected.value
 AND ${combatJson('incoming.value')}=${combatJson('prior.value')})
)`;
