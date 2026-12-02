// Bạo Tẩu chủ động và tự động: không tạo, giữ hoặc học qua sách phong ấn.
export function forbiddenPetBookSkill(id) {
  return id === 6074 || id === 6075;
}
export function forbiddenPetBookId(id) {
  return Number.isSafeInteger(id) && id >= 920000000 &&
    forbiddenPetBookSkill(Math.floor((id - 920000000) / 128));
}
export function forbiddenPetBook(item) {
  const definition = item?.recordedDefinition;
  return forbiddenPetBookId(item?.itemId ?? item?.id) ||
    forbiddenPetBookSkill(item?.sealedPetSkill?.id) ||
    (definition?.type === 31 && definition.power1 === 186 && forbiddenPetBookSkill(definition.powerValue1));
}
