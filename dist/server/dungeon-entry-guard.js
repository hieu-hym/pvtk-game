import {combatFields,selectedLegion} from './legion-battle.js';

// Cập nhật bước đi/nhật ký không làm đổi bộ dữ liệu đã dùng để dựng trận.
export function dungeonEntryGuard(records,players,value) {
  let sql='';const values=[];
  for(let index=0;index<players.length;index++){
    const player=players[index],{role,save}=records[index];
    const selected=player.legionRoleIds?selectedLegion(save,role):[role];
    for(const actor of selected){
      const paths=combatFields.map(key=>[key]);
      paths.push(['icon1'],['icon2'],['icon3']);
      if(actor.id===player.role_id){
        paths.push(['mapId'],['quests'],['dailyActivity','day'],['dailyActivity','completed'],
          ['palaceChallenge'],['partyQuestBattle'],['battles','last'],['battles','cooldowns',String(value.dungeon.groupId)]);
        if(player.id===value.teams[0].leaderId)paths.push(['x'],['y']);
      }
      const extracts=paths.map(path=>`json_extract(actor.value,'$.${path.map(key=>JSON.stringify(key)).join('.')}')`);
      const expected=paths.map(path=>path.reduce((current,key)=>current?.[key],actor)??null);
      sql+=` AND EXISTS (SELECT 1 FROM game_saves saved,json_each(saved.save_json,'$.characters') actor
        WHERE saved.user_id=? AND json_extract(actor.value,'$.id')=?
        AND EXISTS (SELECT 1 FROM json_each(saved.save_json,'$.accounts') account
          WHERE json_extract(account.value,'$.id')=json_extract(actor.value,'$.accountId'))
        AND json_array(${extracts.join(',')})=json(?))`;
      values.push(player.user_id,actor.id,JSON.stringify(expected));
    }
  }
  return {sql,values};
}
