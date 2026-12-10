// 只覆盖 contracts/sse-payload.schema.json 实际用到的 draft-07 关键字的小校验器。
// schema 用了这里没实现的关键字时，unsupportedKeywords() 会列出来，测试据此失败，避免悄悄放水。

export const SUPPORTED_KEYWORDS = new Set([
  '$schema', '$id', 'title', 'description', // 注解，不参与校验
  'type', 'enum', 'minimum', 'required', 'properties', 'additionalProperties', 'items',
])

/** 列出 schema（含嵌套子 schema）里本校验器不支持的关键字。只沿 properties 的值和 items 递归。 */
export function unsupportedKeywords(schema, path = '#') {
  const found = []
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    if (typeof schema !== 'boolean') found.push(path + ' (schema 不是对象或布尔值)')
    return found
  }
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED_KEYWORDS.has(key)) found.push(path + '/' + key)
  }
  if (schema.properties) {
    for (const [name, sub] of Object.entries(schema.properties)) found.push(...unsupportedKeywords(sub, path + '/properties/' + name))
  }
  if (schema.items !== undefined) {
    if (Array.isArray(schema.items)) found.push(path + '/items (数组形式的 items)')
    else found.push(...unsupportedKeywords(schema.items, path + '/items'))
  }
  if (typeof schema.additionalProperties === 'object' && schema.additionalProperties !== null) {
    found.push(...unsupportedKeywords(schema.additionalProperties, path + '/additionalProperties'))
  }
  return found
}

function typeOf(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number'
  return typeof value
}

function matchesType(value, type) {
  const actual = typeOf(value)
  if (type === 'number') return actual === 'number' || actual === 'integer'
  return actual === type
}

/** 返回错误列表，空数组表示通过。 */
export function validate(schema, value, path = '$') {
  if (schema === true) return []
  if (schema === false) return [path + ': 不允许出现']
  const errors = []
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some(t => matchesType(value, t))) {
      return [path + ': 类型应为 ' + types.join('|') + '，实际是 ' + typeOf(value)]
    }
  }
  if (schema.enum !== undefined && !schema.enum.some(v => JSON.stringify(v) === JSON.stringify(value))) {
    errors.push(path + ': 取值 ' + JSON.stringify(value) + ' 不在 enum 里')
  }
  if (schema.minimum !== undefined && typeof value === 'number' && value < schema.minimum) {
    errors.push(path + ': 小于 minimum ' + schema.minimum)
  }
  if (typeOf(value) === 'object') {
    for (const key of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(path + ': 缺少必填字段 ' + key)
    }
    const props = schema.properties || {}
    for (const [key, child] of Object.entries(value)) {
      if (Object.prototype.hasOwnProperty.call(props, key)) {
        errors.push(...validate(props[key], child, path + '.' + key))
      } else if (schema.additionalProperties !== undefined) {
        errors.push(...validate(schema.additionalProperties, child, path + '.' + key).map(e => e.replace(': 不允许出现', ': 不允许的额外字段')))
      }
    }
  }
  if (typeOf(value) === 'array' && schema.items !== undefined) {
    value.forEach((item, i) => errors.push(...validate(schema.items, item, path + '[' + i + ']')))
  }
  return errors
}
