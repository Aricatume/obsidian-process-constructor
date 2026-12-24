// Список проверок для видов полей. Плагину нужен только этот файл.
// needs: рядом нужно второе поле, его значение идёт вторым аргументом check().
import { account, bic, inn, kpp, ogrn, phone, snils } from "./numbers.mjs";
import { money } from "./money.mjs";

export const CHECKS = {
  инн: { say: "ИНН: 10 цифр у организации, 12 у человека и ИП", check: inn },
  кпп: { say: "КПП: 9 знаков", check: kpp },
  огрн: { say: "ОГРН: 13 цифр, у ИП 15", check: ogrn },
  снилс: { say: "СНИЛС: 11 цифр", check: snils },
  бик: { say: "БИК банка: 9 цифр", check: bic },
  счёт: { say: "номер счёта: 20 цифр, сверяется с БИК", check: account, needs: "бик" },
  телефон: { say: "телефон в виде +79990000000", check: phone },
  деньги: { say: "сумма в рублях и копейках", check: money },
};

export { account, bic, inn, kpp, ogrn, phone, snils };
export { money, rub, words, vat, vatOf, vatInside, RATES } from "./money.mjs";
export { moneyWords, numberWords, readNumber } from "./words.mjs";
