export function isValidSectionName(name) {
  return typeof name === 'string'
    && name.length >= 1
    && name.length <= 24
    && !/[\u0000-\u001f]/.test(name);
}
