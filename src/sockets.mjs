// Шифрованное соединение на настольном компьютере. tls это модуль Node, его передаёт вызывающий: require("tls").
// Сертификат проверяется всегда. Кроме встроенных центров доверяем тем, что добавлены в систему, это нужно на рабочих компьютерах.
export const secure = (tls) => ({ host, port }) => new Promise((ok, no) => {
  let ca;
  try {
    ca = [...tls.getCACertificates("default"), ...tls.getCACertificates("system")];
  } catch { /* в старых версиях такого списка нет, хватит встроенных */ }
  const s = tls.connect({ host, port, servername: /^[\d.]+$|:/.test(host) ? undefined : host, ...(ca?.length && { ca }) });
  const early = [];
  let data = (b) => void early.push(b), closed = () => {}, last = null;
  s.once("secureConnect", () => ok({
    write: (b) => void s.write(b),
    onData: (f) => {
      data = f;
      for (const b of early.splice(0)) f(b);
    },
    onClose: (f) => (closed = f),
    close: () => s.destroy(),
  }));
  s.on("data", (b) => data(b));
  s.on("error", (e) => (no((last = e))));
  s.on("close", () => (no(last ?? new Error("closed")), closed(last)));
});
