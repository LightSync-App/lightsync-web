export function isValidSectionName(name) {
  return typeof name === 'string'
    && name.trim().length >= 1
    && name.trim().length <= 24
    && !/[\u0000-\u001f]/.test(name);
}
