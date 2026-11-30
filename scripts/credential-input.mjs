export function credentialValue(label, raw) {
  let value = raw.trim();
  if (value.startsWith(`${label}=`)) value = value.slice(label.length + 1).trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  value = value.replace(/\s/g, '');
  const valid = label === 'aws_access_key_id' ? /^(ASIA|AKIA)[A-Z0-9]{16}$/.test(value)
    : label === 'aws_secret_access_key' ? /^[A-Za-z0-9/+=]{40}$/.test(value)
    : /^[A-Za-z0-9/+=]{100,}$/.test(value);
  if (!valid) throw new Error(`${label}: valor vazio, incompleto ou com formato incorreto. Copie novamente o campo correspondente em AWS Details.`);
  return value;
}
