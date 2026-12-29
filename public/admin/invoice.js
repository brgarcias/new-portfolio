// The invoice generator (/admin/invoice). It fills in the month, the hours,
// the number and the total, shows the page as it will print and saves the PDF
// with jsPDF (public/admin/vendor). It uses the panel's login: the company,
// the client and the rate come from /admin/invoice/data, which only answers
// Bruno's GitHub account. This file is public, so none of that goes here.
(() => {
  // The months in the name of the file, and in the date of the invoice.
  const fileMonths = [
    'JAN',
    'FEB',
    'MAR',
    'APR',
    'MAY',
    'JUN',
    'JUL',
    'AUG',
    'SEPT',
    'OCT',
    'NOV',
    'DEC',
  ];
  const dateMonths = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const monthNames = [
    'Janeiro',
    'Fevereiro',
    'Março',
    'Abril',
    'Maio',
    'Junho',
    'Julho',
    'Agosto',
    'Setembro',
    'Outubro',
    'Novembro',
    'Dezembro',
  ];

  // Every weekday counts, holidays included, except these (month-day).
  const hoursPerDay = 8;
  const daysOff = ['12-25'];
  // Up to this day, the month suggested is still the one that just ended.
  const lastDayForPreviousMonth = 10;

  const settingsKey = 'invoice-settings';
  const messages = {
    login: 'Entre no painel com o GitHub para usar o gerador.',
    account: 'Esta conta do GitHub não tem acesso ao gerador.',
    missing:
      'Os dados da invoice não estão configurados neste endereço ' +
      '(variável INVOICE_DATA, no Netlify).',
    github: 'Não consegui confirmar o login no GitHub. Recarregue a página.',
  };

  const $ = (id) => document.getElementById(id);
  const two = (value) => String(value).padStart(2, '0');
  const money = (cents) =>
    (cents / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  let data = null;

  // "176", "176.5" or "176,5", in whole hundredths.
  function hundredths(text) {
    const match = /^(\d{1,4})(?:[.,](\d{1,2}))?$/.exec(text.trim());
    return match
      ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
      : null;
  }

  function period() {
    const month = Number($('month').value);
    const year = Number($('year').value);
    const valid = Number.isInteger(year) && year >= 2020 && year <= 2099;
    return { month, year, valid };
  }

  function suggestHours() {
    const { month, year, valid } = period();
    if (!valid) return;
    const off = [];
    let days = 0;
    for (
      let date = new Date(year, month, 1);
      date.getMonth() === month;
      date.setDate(date.getDate() + 1)
    ) {
      if (date.getDay() === 0 || date.getDay() === 6) continue;
      const day = two(date.getDate());
      if (daysOff.includes(`${two(month + 1)}-${day}`)) {
        off.push(`${day}/${two(month + 1)}`);
      } else days += 1;
    }
    const hours = days * hoursPerDay;
    $('hours').value = hours;
    $('hint').textContent =
      `Sugestão: ${days} dias × ${hoursPerDay} h = ${hours} h` +
      (off.length ? ` (sem ${off.join(', ')})` : '');
  }

  function readForm() {
    const hours = hundredths($('hours').value);
    const rate = hundredths($('rate').value);
    const { month, year, valid } = period();
    const most = valid ? new Date(year, month + 1, 0).getDate() * 24 : 744;
    let error = '';
    if (!hours) error = 'Digite as horas como 176 ou 176,5.';
    else if (hours > most * 100) error = `Esse mês só tem ${most} horas.`;
    else if (!valid) error = 'Digite o ano com 4 dígitos.';
    else if (!rate) error = 'Confira o valor por hora nas configurações.';
    // Dated the first day of the next month. The numbers restart in January.
    const issued = new Date(year, month + 1, 1);
    return {
      error,
      hours: hours ?? 0,
      rate: rate ?? 0,
      total: Math.round(((hours ?? 0) * (rate ?? 0)) / 100),
      date: valid
        ? `1-${dateMonths[issued.getMonth()]}-${two(issued.getFullYear() % 100)}`
        : '',
      number: `${year}-${String(month + 1).padStart(3, '0')}`,
      month: String(month + 1),
      file: `${data.company}_${fileMonths[month]}${year}.pdf`,
      description: $('description').value,
    };
  }

  // The page, in points, as a list of shapes. The preview and the PDF draw
  // the same list, so they cannot differ.
  function layout(invoice) {
    const shapes = [];
    const text = (value, x, y, options) =>
      shapes.push({ text: value, x, y, size: 10, align: 'left', ...options });
    const line = (...points) => shapes.push({ line: points });
    const box = (...rect) => shapes.push({ box: rect });
    const right = { align: 'right' };
    const boldRight = { bold: true, align: 'right' };

    text('INVOICE', 39, 71, { size: 28, bold: true, color: '#d7e4e8' });
    text(data.company, 38, 114.9, { size: 11 });
    text(data.address, 38, 134.8);
    text(data.phone, 38, 150.5);
    for (const [label, value, y] of [
      ['DATE:', invoice.date, 150.5],
      ['INVOICE Nº:', invoice.number, 166.3],
      ['MONTH OF SERVICE:', invoice.month, 179.5],
    ]) {
      text(label, 483, y, boldRight);
      text(value, 553.9, y, right);
    }
    text('Invoice to:', 38, 197.8, { bold: true });
    data.client.forEach((value, index) =>
      text(value, 38, [213.5, 229.3, 245, 257.6][index]),
    );

    const columns = [37.3, 285.5, 406.2, 484.6, 555.4];
    const [top, head, bottom, end] = [295.1, 310.3, 419.8, 435];
    box(columns[0], top, columns[4] - columns[0], head - top);
    box(columns[3], bottom, columns[4] - columns[3], end - bottom);
    columns.forEach((x, index) => line(x, top, x, index > 2 ? end : bottom));
    for (const y of [top, head, bottom]) line(columns[0], y, columns[4], y);
    line(columns[3], end, columns[4], end);
    ['DESCRIPTION', 'HOURS', 'HOURLY RATE', 'TOTAL US$'].forEach(
      (label, index) =>
        text(label, (columns[index] + columns[index + 1]) / 2, 307.3, {
          bold: true,
          align: 'center',
        }),
    );
    text(invoice.description, 38.6, 321.2, { width: 244 });
    text(money(invoice.hours), 405.2, 322.5, right);
    text('$', 410, 322.5);
    text(money(invoice.rate), 480.1, 322.5, right);
    text('$', 490.6, 322.5);
    text(money(invoice.total), 551.6, 322.5, right);
    text('TOTAL', 478.6, 432.1, boldRight);
    text('$', 490.6, 432.1);
    text(money(invoice.total), 551.6, 432.1, right);
    text('NOTE:', 38, 478.9);
    return shapes;
  }

  const newDocument = () =>
    new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
  const ruler = newDocument();

  // A long description wraps inside its column.
  function linesOf({ text, width, size }) {
    if (!width) return [text];
    ruler.setFont('helvetica', 'normal').setFontSize(size);
    return ruler.splitTextToSize(text, width).slice(0, 7);
  }

  function drawPreview(shapes) {
    const svg = $('preview');
    svg.replaceChildren();
    const add = (name, attributes, content) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', name);
      for (const [key, value] of Object.entries(attributes)) {
        node.setAttribute(key, value);
      }
      if (content) node.textContent = content;
      svg.append(node);
    };
    const anchors = { left: 'start', center: 'middle', right: 'end' };
    for (const shape of shapes) {
      if (shape.box) {
        const [x, y, width, height] = shape.box;
        add('rect', { x, y, width, height, fill: '#dee9f6' });
      } else if (shape.line) {
        const [x1, y1, x2, y2] = shape.line;
        add('line', { x1, y1, x2, y2, stroke: '#000', 'stroke-width': 0.5 });
      } else {
        linesOf(shape).forEach((content, index) =>
          add(
            'text',
            {
              x: shape.x,
              y: shape.y + index * 12,
              'font-size': shape.size,
              'font-weight': shape.bold ? 700 : 400,
              fill: shape.color ?? '#000',
              'text-anchor': anchors[shape.align],
            },
            content,
          ),
        );
      }
    }
  }

  function savePdf(invoice) {
    const pdf = newDocument();
    pdf.setProperties({
      title: invoice.file.replace(/\.pdf$/, ''),
      author: data.company,
    });
    pdf.setLineWidth(0.5).setLineCap('square');
    for (const shape of layout(invoice)) {
      if (shape.box) pdf.setFillColor('#dee9f6').rect(...shape.box, 'F');
      else if (shape.line) pdf.line(...shape.line);
      else {
        pdf
          .setFont('helvetica', shape.bold ? 'bold' : 'normal')
          .setFontSize(shape.size)
          .setTextColor(shape.color ?? '#000000');
        linesOf(shape).forEach((content, index) =>
          pdf.text(content, shape.x, shape.y + index * 12, {
            align: shape.align,
          }),
        );
      }
    }
    pdf.save(invoice.file);
  }

  function update() {
    const invoice = readForm();
    $('error').textContent = invoice.error;
    $('done').textContent = '';
    $('generate').disabled = Boolean(invoice.error);
    $('total').textContent = `US$ ${money(invoice.total)}`;
    $('date').textContent = invoice.date;
    $('number').textContent = invoice.number;
    $('file').textContent = invoice.file;
    drawPreview(layout(invoice));
  }

  // Only what differs from the data stays in the browser, so a new rate on
  // Netlify is not hidden by the old one.
  const settings = ['rate', 'description'];

  function readSettings() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(settingsKey)) ?? {};
    } catch {}
    for (const name of settings) $(name).value = saved[name] ?? data[name];
  }

  function saveSettings() {
    const changed = settings
      .filter((name) => $(name).value !== data[name])
      .map((name) => [name, $(name).value]);
    try {
      localStorage.setItem(
        settingsKey,
        JSON.stringify(Object.fromEntries(changed)),
      );
    } catch {}
  }

  function start() {
    readSettings();
    $('month').append(
      ...monthNames.map(
        (name, index) => new Option(`${name} (${fileMonths[index]})`, index),
      ),
    );
    const today = new Date();
    const back = today.getDate() <= lastDayForPreviousMonth ? 1 : 0;
    const suggested = new Date(today.getFullYear(), today.getMonth() - back, 1);
    $('month').value = suggested.getMonth();
    $('year').value = suggested.getFullYear();
    suggestHours();

    $('form').addEventListener('input', ({ target }) => {
      if (target.id === 'month' || target.id === 'year') suggestHours();
      if (settings.includes(target.id)) saveSettings();
      update();
    });
    $('form').addEventListener('submit', (event) => {
      event.preventDefault();
      const invoice = readForm();
      if (invoice.error) return;
      savePdf(invoice);
      $('done').textContent = `${invoice.file} foi para a pasta de downloads.`;
    });
    update();
    $('gate').hidden = true;
    $('tool').hidden = false;
  }

  function refuse(reason) {
    const link = document.createElement('a');
    link.href = '/admin';
    link.textContent = 'Ir para o painel';
    $('gate').replaceChildren(messages[reason] ?? messages.github, ' ', link);
  }

  // The login Decap keeps in this browser.
  function panelToken() {
    try {
      return JSON.parse(localStorage.getItem('decap-cms-user'))?.token;
    } catch {
      return undefined;
    }
  }

  async function open() {
    const token = panelToken();
    if (!token) return refuse('login');
    let response;
    let body;
    try {
      response = await fetch('/admin/invoice/data', {
        headers: { Authorization: `Bearer ${token}` },
      });
      body = await response.json();
    } catch {
      return refuse('github');
    }
    if (!response.ok) return refuse(body.error);
    data = body;
    start();
  }

  open();
})();
