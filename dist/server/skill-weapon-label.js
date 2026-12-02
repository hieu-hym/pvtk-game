// Tên điều kiện vũ khí theo enum kỹ năng gốc; không thay đổi luật sử dụng.
const skillWeaponNames = {
  0:'không giới hạn vũ khí',1:'vũ khí cận chiến hoặc tay không',2:'kiếm đơn hoặc đao đơn',
  3:'trọng kiếm, trọng đao, vũ khí nặng hai tay hoặc trường thương',4:'nỏ hoặc cung',5:'một vũ khí đơn hoặc tay không',
  6:'một kiếm đơn',7:'hai kiếm đơn',8:'trọng kiếm',9:'đao',10:'hai đao đơn',11:'trọng đao',
  12:'vũ khí nặng hai tay',13:'trường thương',14:'nỏ',15:'hai nỏ đơn',16:'trọng nỏ',17:'cung',18:'tay không',
  19:'pháp trượng',20:'kiếm',21:'một đao đơn',22:'pháp khí',23:'súng',24:'hai súng đơn',25:'trọng súng',
  26:'chùy',27:'hai chùy đơn',28:'trọng chùy',29:'quạt'
};
export function skillWeaponLabel(type) { return skillWeaponNames[type] ?? 'loại vũ khí ghi trong kỹ năng'; }
