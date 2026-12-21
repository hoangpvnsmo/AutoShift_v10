const labels = {
  1: "Ca 1 (Đêm)",
  2: "Ca 2 (Ngày)",
  3: "Ca 3 (Chiều)",
  "1,3": "Ca 1,3 (Đêm và Chiều)",
  OFF: "Nghỉ",
  DT: "Đào tạo",
  CT: "Công tác",
  LD: "Trực lãnh đạo",
  P: "Nghỉ phép",
  BKD: "Bất khả dụng",
};
export function renderSwap(event, link) {
  const names = JSON.parse(event.names);
  const { changes } = JSON.parse(event.changes);
  const rows = changes.map(({ day, employee_id, old, code }) => ({
    date: day.split("-").reverse().join("/"),
    name: names[employee_id] || "#" + employee_id,
    before: labels[old] ?? old,
    after: labels[code] ?? code,
  }));
  const lines = rows.map(
    ({ date, name, before, after }) =>
      date + " · " + name + " · " + before + " → " + after,
  );
  const url = /^https?:\/\//i.test(link) ? link + "/#schedule" : "";
  const stamp = new Date(event.stamp).toLocaleString("en-GB", {
    dateStyle: "short", timeStyle: "medium",
    timeZone: "Asia/Ho_Chi_Minh",
  });
  return {
    html: swapHtml(rows, event, stamp, url),
    subject:
      "[NSMO] " +
      event.action +
      " · Lịch trực thực tế " +
      event.month +
      " · #" +
      event.event_id,
    body: [
      "Kính gửi anh/chị,",
      "",
      "Lịch trực thực tế đã thay đổi như sau.",
      "",
      ...lines,
      "",
      "Người thực hiện: " + event.actor,
      "Thời gian: " + stamp,
      "",
      url
        ? "Xem lịch thực tế: " + url
        : "Vui lòng xem Lịch thực tế trên AutoShift.",
      "NSMO · Thông báo tự động",
    ].join("\r\n"),
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function swapHtml(rows, event, stamp, url) {
  const cards = rows
    .map(
      ({ date, name, before, after }) => `<tr>
    <td style="padding:16px;background:#f4f7fb;border-bottom:6px solid white">
      <strong>${escapeHtml(name)}</strong> &nbsp; · &nbsp; ${escapeHtml(date)}
      <div style="margin-top:8px">Ca trước &nbsp; <s style="color:#bf2828">${escapeHtml(before)}</s></div>
      <div>Ca sau &nbsp; <strong style="color:#08783b">${escapeHtml(after)}</strong></div>
    </td></tr>`,
    )
    .join("");
  return `<!doctype html><html lang="vi"><body style="margin:0;background:#eef3f8">
    <table role="presentation" width="100%" align="center" cellspacing="0" cellpadding="0"
      style="max-width:620px;background:white;color:#253650;font:15px/1.6 Arial,sans-serif">
      <tr><td style="padding:22px">
        <h1 style="font-size:21px;color:#c62b24;margin:0;border-bottom:1px solid #dde5ed;padding-bottom:10px">THÔNG TIN ĐỔI LỊCH CA</h1>
        <p>Lịch trực thực tế tháng <b>${escapeHtml(event.month.split("-").reverse().join("/"))}</b><br>
        Người thực hiện &nbsp; ${escapeHtml(event.actor || "Chưa xác định")}<br>
        Thời gian &nbsp; ${escapeHtml(stamp)}</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${cards}</table>
        ${url ? `<p><a style="color:#084fab;font-weight:bold" href="${escapeHtml(url)}">Xem lịch trực thực tế</a></p>` : ""}
        <div style="color:#52647c;font-size:13px;margin-top:16px">NSMO · Thông báo tự động từ AutoShift</div>
      </td></tr>
    </table></body></html>`;
}
