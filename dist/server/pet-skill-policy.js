// Giới hạn duy nhất cho học, giao diện, bản lưu và thách đấu.
export const petSkillLimits = Object.freeze({learned:16,innate:9,bookInnate:4,total:25,maxLevel:22});
const knownPetInnateIds = new Set([5000,5001,5002,5010,5011,5012,5013,5014,5015,5017,5018,5019,5020,5021,5022,5023,5025,5026,5027,5028,5029,5030,5031,5032,5033,5034,5035,5036,5037,5038,5039,5040,5041,5042,5043,5044,5045,5046,5047,5048,5050,5051,5052,5053,5054,5055,5100,5101,5102,5103,5104,5105,5106,5107,5108,5109,5110,5111,5112,5113,5116,5117,5118,5119,5120,5121,5122,5123,5124,5125,5126,5127,5128,5129,5130,5131,6001,6002,6003,6004,6005,6006,6007,6008,6009,6010,6011,6012,6013,6014,6015,6016,6017,6018,6019,6020,6021,6022,6023,6024,6025,6026,6027,6028,6029,6030,6031,6032,6033,6034,6035,6036,6037,6038,6039,6040,6041,6042,6043,6044,6045,6046,6048,6049,6050,6051,6052,6053,6054,6055,6056,6057,6058,6059,6060,6062,6063,6064,6065,6066,6067,6068,6069,6070,6071,6072,6073,6074,6075,6076,6077,6078,6079,6080,6081,6082,6083,6084,6085,6086,6087,6088,6089,6090,6091,6092,6093,6094,6101,6102,6103,6104,6105,6106,6107,6108,6109,6110,6111,6112,6113,6114,6115,6116,6117,6118,6119,6120,6121,6122,6123,6124,6125,6126,6127,6128,6129,6130,6131,6132,6133,6134,6136,6138,6139,6140,6141,6142,6146,6147,6148,6149,6150,6151,6152,6153,6154,6155,6156,6157,6158,6159,6160,6161,6162,6163,6164,6165,6166,6167,6168,6169,6170,6171,6172,6173,6174,6175,6176,6177,6178,6179,6180,6181,6182,6183,6184,6185,6186,6187,6188,6189,6190,6191,6192,6193,6194,6195,6196,6197,6198,6199,6200,6201,6202,6203,6204,6205,6206,6583,6585,20000,20001,20002]);
const knownPetMentorIds = new Set([800,801,802,803,804,805,806,807,808,809,810,811,812,813,814,815,816,817,900,901,902,903,904,905,906,907,908,909,910,911,912,913,914,915,916,917,918,919,920,921,922,923,924,925,926,927,928,929,930,931,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970]);
export function isPetInnateSkill(skill) {
  if (!skill || knownPetMentorIds.has(skill.id)) return false;
  return knownPetInnateIds.has(skill.id) || skill.id>=5000 && skill.id<7000 || skill.kind==='innate';
}
export function hasPetBaseSkill(skill) {
  return !!skill && !(skill.addLevel>0 && skill.level<=skill.addLevel);
}
export function petSkillCounts(pet) {
  const seen=new Set(),counts={learned:0,innate:0,bookInnate:0};
  for(const skill of [...(pet?.skills||[]),...(pet?.innateSkillList||[])]) {
    if(!hasPetBaseSkill(skill)||seen.has(skill.id))continue;
    seen.add(skill.id);
    if(isPetInnateSkill(skill)){counts.innate++;if(skill.isLearnByBook)counts.bookInnate++;}
    else counts.learned++;
  }
  return counts;
}
function capSavedPetSkill(skill) {
  if (skill.level<=petSkillLimits.maxLevel) return skill;
  const {wireBase64,...record}=skill;
  const level=petSkillLimits.maxLevel;
  const base=skill.level-(skill.addLevel||0);
  return {...record,level,addLevel:Math.max(0,level-base)};
}
export function validPetSkillLimits(pet) {
  if(!pet || !Array.isArray(pet.skills))return !pet || pet.skills==null;
  const c=petSkillCounts(pet);
  const rows=[...pet.skills,...(pet.innateSkillList||[]),...(pet.reservePetSkills||[])];
  return rows.every(skill=>!skill||skill.level<=petSkillLimits.maxLevel) &&
    c.learned<=petSkillLimits.learned && c.innate<=petSkillLimits.innate && c.bookInnate<=petSkillLimits.bookInnate;
}
export function normalizePetSkillLimits(pet) {
  if(!pet || !Array.isArray(pet.skills))return false;
  const before=JSON.stringify([pet.skills,pet.innateSkillList,pet.reservePetSkills,pet.autoSkills,pet.initiativeSkill]);
  const rows=new Map();
  for(const skill of [...pet.skills,...(pet.innateSkillList||[])]) {
    if(!skill || !Number.isInteger(skill.id) || !Number.isInteger(skill.level))continue;
    const previous=rows.get(skill.id),base=skill.level-(skill.addLevel||0);
    if(!previous || base>previous.level-(previous.addLevel||0) || base===previous.level-(previous.addLevel||0)&&skill.level>previous.level)rows.set(skill.id,skill);
  }
  const active=new Set([pet.initiativeSkill,...(pet.autoSkills||[])]),learned=[],innate=[],equipment=[];
  for(const skill of rows.values()) {
    if(!hasPetBaseSkill(skill))equipment.push(skill);
    else if(isPetInnateSkill(skill))innate.push(skill);
    else learned.push(skill);
  }
  // Thiên phú đang dùng được ưu tiên; không tự khôi phục kỹ năng dự trữ.
  innate.sort((a,b)=>(active.has(a.id)?0:a.isLearnByBook?1:2)-(active.has(b.id)?0:b.isLearnByBook?1:2));
  let books=0;
  const selected=[...innate.filter(s=>!s.isLearnByBook||++books<=petSkillLimits.bookInnate).slice(0,petSkillLimits.innate),...learned.slice(0,petSkillLimits.learned),...equipment];
  const ids=new Set(selected.map(s=>s.id)),reserve=new Map();
  for(const skill of [...(pet.reservePetSkills||[]),...rows.values()])if(skill&&!ids.has(skill.id))reserve.set(skill.id,skill);
  pet.skills=selected.map(capSavedPetSkill);
  if(reserve.size)pet.reservePetSkills=[...reserve.values()].map(capSavedPetSkill);else delete pet.reservePetSkills;
  delete pet.innateSkillList;
  if(Array.isArray(pet.autoSkills))pet.autoSkills=pet.autoSkills.map(id=>ids.has(id)?id:0);
  if(pet.initiativeSkill>0&&!ids.has(pet.initiativeSkill))pet.initiativeSkill=-1;
  return before!==JSON.stringify([pet.skills,pet.innateSkillList,pet.reservePetSkills,pet.autoSkills,pet.initiativeSkill]);
}
export function normalizeSavePetSkills(save) {
  let changed=false;
  for(const role of [...(save?.characters||[]),...(save?.deletedCharacters||[])]) {
    const lists=[role?.inventory,role?.nativePersonalStorage?.items,role?.nativeVipStorage?.items,role?.nativeHighVipStorage?.items,role?.pendingLoot,role?.nativeStall?.rows,...(role?.mobileWarehouses||[])];
    for(const list of lists)if(Array.isArray(list))for(const item of list)if(item?.pet)changed=normalizePetSkillLimits(item.pet)||changed;
  }
  return changed;
}
