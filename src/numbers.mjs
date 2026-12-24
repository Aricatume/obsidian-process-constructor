// Реквизиты: ИНН, КПП, ОГРН, СНИЛС, БИК, счёт, телефон. Только код, без модели.
// Каждая проверка возвращает { ok, value, why, note }:
//   value: номер в одном виде, why: почему не годится, note: годится, но человеку стоит знать.

export const good = (value, note = "") => ({ ok: true, value, why: "", note });
export const bad = (why) => ({ ok: false, value: "", why, note: "" });

const count = (n, one, few, many) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;
const digits = (n) => count(n, "цифра", "цифры", "цифр");

// Убирает подпись («ИНН:», «р/с №») и разделители. Чужие знаки внутри номера не чинит: называет их.
function bare(text, label) {
  return String(text ?? "").normalize("NFKC").trim().replace(label, "").replace(/^[\s:№#=.-]+|[\s.,;]+$/g, "").replace(/[\s\u2010-\u2015\u2212-]/g, "");
}
function onlyDigits(s, name) {
  if (!s) return `${name} не указан`;
  const odd = s.match(/\D/u)?.[0];
  return odd ? `В номере лишний знак «${odd}»: ${name} состоит только из цифр` : "";
}
const sum = (s, weights) => weights.reduce((t, w, i) => t + w * Number(s[i]), 0);
const TYPO = "Скорее всего, в одной из цифр опечатка: сверьте с документом";

// ИНН и КПП часто пишут через черту: 7700000000/770001001
const INN = /^\s*ИНН(\s*\/\s*КПП)?(?!\p{L})/iu;
const KPP = /^\s*(ИНН\s*\/\s*)?КПП(?!\p{L})/iu;
const pair = (s) => s.match(/^(\d+)[/\\]([\dA-Z]+)$/i);

const W = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
const innDigit = (s, n) => (sum(s, W.slice(W.length - n)) % 11) % 10;
export function inn(text) {
  let s = bare(text, INN);
  s = pair(s)?.[1] ?? s;
  const odd = onlyDigits(s, "ИНН");
  if (odd) return bad(odd);
  if (s.length !== 10 && s.length !== 12) return bad(`В ИНН ${digits(s.length)}, а нужно 10 у организации или 12 у человека и ИП`);
  if (/^0+$/.test(s)) return bad("ИНН из одних нулей не бывает");
  const right = s.length === 10 ? innDigit(s, 9) === +s[9] : innDigit(s, 10) === +s[10] && innDigit(s, 11) === +s[11];
  return right ? good(s) : bad(`ИНН не сходится с контрольной цифрой. ${TYPO}`);
}

// У КПП контрольной цифры нет: проверить можно только вид.
export function kpp(text) {
  let s = bare(text, KPP).toUpperCase();
  s = pair(s)?.[2] ?? s;
  if (!s) return bad("КПП не указан");
  if (/[А-ЯЁ]/.test(s)) return bad("В КПП русская буква. Там бывают только цифры, а на пятом и шестом месте ещё латинские буквы");
  if (s.length !== 9) return bad(`В КПП ${count(s.length, "знак", "знака", "знаков")}, а нужно 9`);
  if (!/^\d{4}[\dA-Z]{2}\d{3}$/.test(s)) return bad("В КПП лишний знак. Буквы бывают только на пятом и шестом месте, остальное цифры");
  if (/^0+$/.test(s)) return bad("КПП из одних нулей не бывает");
  return good(s);
}

export function ogrn(text) {
  const s = bare(text, /^\s*(ОГРНИП|ОГРН)(?!\p{L})/iu);
  const odd = onlyDigits(s, "ОГРН");
  if (odd) return bad(odd);
  if (s.length !== 13 && s.length !== 15) return bad(`В ОГРН ${digits(s.length)}, а нужно 13 у организации или 15 у ИП`);
  const ip = s.length === 15;
  const right = Number(BigInt(s.slice(0, -1)) % (ip ? 13n : 11n)) % 10 === Number(s.at(-1));
  if (!right) return bad(`${ip ? "ОГРНИП" : "ОГРН"} не сходится с контрольной цифрой. ${TYPO}`);
  if (ip ? s[0] === "4" : /[26789]/.test(s[0])) return bad("Это номер записи в реестре (ГРН), а не ОГРН. Возьмите ОГРН из той же выписки");
  if (ip ? s[0] !== "3" : !/[15]/.test(s[0])) return bad(ip ? "ОГРНИП начинается с 3" : "ОГРН начинается с 1 или 5");
  return good(s);
}

export function snils(text) {
  const s = bare(text, /^\s*СНИЛС(?!\p{L})/iu);
  const odd = onlyDigits(s, "СНИЛС");
  if (odd) return bad(odd);
  if (s.length !== 11) return bad(`В СНИЛС ${digits(s.length)}, а нужно 11`);
  if (/^0{9}/.test(s)) return bad("СНИЛС из одних нулей не бывает");
  const value = `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6, 9)} ${s.slice(9)}`;
  if (Number(s.slice(0, 9)) <= 1001998) return good(value, "Это один из самых первых номеров, у них контрольное число не проверяется. Сверьте с документом");
  return (sum(s, [9, 8, 7, 6, 5, 4, 3, 2, 1]) % 101) % 100 === Number(s.slice(9)) ? good(value) : bad(`СНИЛС не сходится с контрольным числом. ${TYPO}`);
}

const BIC = /^\s*БИК(?!\p{L})/iu;
export function bic(text) {
  const s = bare(text, BIC);
  const odd = onlyDigits(s, "БИК");
  if (odd) return bad(odd);
  if (s.length !== 9) return bad(`В БИК ${digits(s.length)}, а нужно 9`);
  if (!/^[012]/.test(s) || /^\d0{8}$/.test(s)) return bad("Такого БИК не бывает: он начинается с 0, 1 или 2");
  return good(s);
}

// Буква вместо цифры бывает только в счетах в клиринговой валюте, на шестом месте
const LETTERS = "АВСЕНКМРТХ";
const LATIN = "ABCEHKMPTX";
const key = (who, account) => [...(who + account)].reduce((t, c, i) => t + ((Number(c) * [7, 1, 3][i % 3]) % 10), 0) % 10;
const ACCOUNT = /^\s*((расч[её]тный|корреспондентский|казначейский|лицевой|банковский)\s+сч[её]т|сч[её]т|корр?\.?\s*\/?\s*сч[её]т|[ркл]\s*\/\s*с(ч)?|сч)(?!\p{L})\.?/iu;
export function account(text, bank) {
  let s = bare(text, ACCOUNT).toUpperCase();
  const at = LATIN.indexOf(s[5]);
  if (s.length === 20 && at >= 0) s = s.slice(0, 5) + LETTERS[at] + s.slice(6);
  const code = LETTERS.indexOf(s[5]);
  const plain = s.length === 20 && code >= 0 ? s.slice(0, 5) + code + s.slice(6) : s;
  const odd = onlyDigits(plain, "Счёт");
  if (odd) return bad(odd);
  if (s.length !== 20) return bad(`В номере счёта ${digits(s.length)}, а нужно 20`);
  if (/^0+$/.test(s)) return bad("Счёт из одних нулей не бывает");
  if (!String(bank ?? "").trim()) return good(s, "Без БИК видно только, что цифр двадцать. Добавьте БИК, и опечатка в счёте найдётся");
  const b = bic(bank);
  if (!b.ok) return bad(`Счёт не проверить, потому что не годится БИК. ${b.why}`);
  if (s.startsWith("0")) return good(s, "Это казначейский счёт, у таких нет контрольной цифры. Сверьте его с документом");
  if (b.value[0] !== "0") return good(s, "Для банка с таким БИК контрольную цифру счёта проверить нельзя. Сверьте его с документом");
  // Счёт открыт в самом Банке России: корсчёт банка, единый казначейский счёт, клиент расчётного центра
  const central = /^(30101|40102)/.test(s) || /00[0-2]$/.test(b.value);
  if (key(central ? `0${b.value.slice(4, 6)}` : b.value.slice(6), plain) !== 0) return bad("Счёт и БИК не подходят друг к другу. Опечатка в счёте или в БИК, либо БИК от другого банка");
  return good(s);
}

export function phone(text) {
  const raw = String(text ?? "").normalize("NFKC").trim();
  if (!/\d/.test(raw)) return bad("Телефон не указан");
  const [, main, ext] = raw.match(/^(.*?)(?:[\s,;(]*(?:доб(?:авочный)?|вн(?:утр(?:енний)?)?|ext)\.?\s*:?\s*(\d{1,6})\)?)?[\s.,;]*$/isu);
  const s = main.replace(/^\s*(?:моб(?:ильный)?|раб(?:очий)?|конт(?:актный)?)?\.?\s*(?:телефон|тел|факс)?\s*[.:]*\s*/iu, "");
  const odd = s.match(/[^\d\s()+.\u2010-\u2015-]/u)?.[0];
  if (odd) return bad(/[,;/]/.test(odd) ? "Здесь несколько номеров. Оставьте один" : `В телефоне лишний знак «${odd}»`);
  if (/\d.*\+/s.test(s)) return bad("Здесь несколько номеров. Оставьте один");
  let d = s.replace(/\D/g, "");
  const plus = s.trim().startsWith("+");
  const done = (value, note) => good(ext ? `${value} доб. ${ext}` : value, note);
  if (plus && /^8[39]/.test(d)) return bad("Номер начинается с +8. Напишите +7 или просто 8");
  if (plus && d[0] !== "7") return d.length >= 8 && d.length <= 15 ? done(`+${d}`, "Номер не российский, проверена только длина") : bad(`В номере ${digits(d.length)}. У номера другой страны их от 8 до 15`);
  if (d.length === 11 && /^[78]/.test(d)) d = d.slice(1);
  else if (plus || d.length !== 10) return bad(d.length < 10 ? `В номере ${digits(d.length)}. Не хватает кода города или оператора` : d.length > 15 ? "Здесь несколько номеров. Оставьте один" : `В номере ${digits(d.length)}, а нужно 11 вместе с +7 или 8`);
  if (/^[67]/.test(d)) return done(`+7${d}`, "Это номер Казахстана");
  if (!/^[3489]/.test(d)) return bad(`Российские коды не начинаются с ${d[0]}. Проверьте цифры после +7`);
  return done(`+7${d}`);
}
