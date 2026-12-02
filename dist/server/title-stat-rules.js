// Danh hiệu dùng cùng luồng thuộc tính bị động; không cộng lại ở luồng hiệu ứng.
export function titleStatRows(title) {
  const rows=Array.isArray(title?.powers)?title.powers:[[title?.power1,title?.value1],[title?.power2,title?.value2]];
  return rows.filter(row=>Array.isArray(row)&&Number.isInteger(row[0])&&row[0]>0&&Number.isFinite(row[1]));
}
export function titleStatValue(rows,id) {
  let total=0;for(const [power,value]of rows||[])if(power===id)total+=value;return total;
}
export function installTitleStatRules(proto,passive,resolve) {
  if(Object.hasOwn(proto,'fullTitleStatRules'))return;
  const skill=proto.getSkillPowerValue,buffer=proto.getPowerValueByBuffer;
  proto.getSkillPowerValue=function(type,id){return skill.call(this,type,id)+(type===passive&&id>0?titleStatValue(resolve(this),id):0)};
  proto.getPowerValueByBuffer=function(id){return buffer.call(this,id)-(this.titlePower1===id?(this.titlePowerValue1||0):0)-(this.titlePower2===id?(this.titlePowerValue2||0):0)};
  Object.defineProperty(proto,'fullTitleStatRules',{value:true});
}
