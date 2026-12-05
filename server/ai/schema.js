// Kiçik JSON Schema qurucusu. Bütün obyektlər strict (additionalProperties:false, bütün sahələr required) —
// Claude structured outputs, Gemini və OpenAI üçün eyni sxem işləyir.
export const S = {
  str: (description) => ({ type: 'string', ...(description ? { description } : {}) }),
  num: (description) => ({ type: 'number', ...(description ? { description } : {}) }),
  int: (description) => ({ type: 'integer', ...(description ? { description } : {}) }),
  bool: (description) => ({ type: 'boolean', ...(description ? { description } : {}) }),
  enum: (values, description) => ({ type: 'string', enum: values, ...(description ? { description } : {}) }),
  arr: (items, description) => ({ type: 'array', items, ...(description ? { description } : {}) }),
  nullable: (schema) => ({ anyOf: [schema, { type: 'null' }] }),
  obj: (properties, description) => ({
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
    ...(description ? { description } : {}),
  }),
};

// Sadə yoxlama: model cavabının sxemə uyğun olduğunu təsdiqləyir (provayderdən asılı olmayaraq).
export function validate(schema, value, pathStr = '$') {
  const errs = [];
  const check = (s, v, p) => innerCheck(s, v, p, (e) => errs.push(e));
  const innerCheck = (s, v, p, push) => {
    if (s.anyOf) { if (!s.anyOf.some((alt) => { const e = []; innerCheck(alt, v, p, (x) => e.push(x)); return !e.length; })) push(`${p}: anyOf`); return; }
    switch (s.type) {
      case 'null': if (v !== null) push(`${p}: null gözlənilir`); break;
      case 'string': if (typeof v !== 'string') push(`${p}: string gözlənilir`); else if (s.enum && !s.enum.includes(v)) push(`${p}: icazəsiz dəyər ${v}`); break;
      case 'number': if (typeof v !== 'number' || Number.isNaN(v)) push(`${p}: number gözlənilir`); break;
      case 'integer': if (!Number.isInteger(v)) push(`${p}: integer gözlənilir`); break;
      case 'boolean': if (typeof v !== 'boolean') push(`${p}: boolean gözlənilir`); break;
      case 'array': if (!Array.isArray(v)) push(`${p}: array gözlənilir`); else v.forEach((x, i) => innerCheck(s.items, x, `${p}[${i}]`, push)); break;
      case 'object':
        if (!v || typeof v !== 'object' || Array.isArray(v)) { push(`${p}: object gözlənilir`); break; }
        for (const k of s.required || []) if (!(k in v)) push(`${p}.${k}: tələb olunur`);
        for (const [k, sub] of Object.entries(s.properties || {})) if (k in v) innerCheck(sub, v[k], `${p}.${k}`, push);
        break;
      default: break;
    }
  };
  check(schema, value, pathStr);
  return errs;
}

// Gemini responseSchema OpenAPI alt-dəstini qəbul edir; additionalProperties/anyOf-u sadələşdiririk.
export function toGeminiSchema(s) {
  if (s.anyOf) {
    const nonNull = s.anyOf.find((x) => x.type !== 'null');
    return { ...toGeminiSchema(nonNull), nullable: true };
  }
  const out = { type: s.type.toUpperCase() };
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.type === 'array') out.items = toGeminiSchema(s.items);
  if (s.type === 'object') {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
    out.required = s.required;
    out.propertyOrdering = Object.keys(s.properties);
  }
  return out;
}
