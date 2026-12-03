import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Maintained here in publication order for dates that tie. Both pages ship as HTML.
const forms = [
  {
    title: '공동출자 참여 상담 신청서', category: '신청서식', date: '2026-12-03',
    description: '태장과의 공동출자를 검토하는 기업을 위한 양식입니다.',
    featured: true, detail: '/joint-investment-consultation',
    basename: 'joint-investment-consultation', filename: '태장_공동출자_참여_상담_신청서',
    formats: ['hwp', 'docx', 'pdf'],
    instructions: [
      '공동출자를 검토하는 기업은 방문 상담, 전화 상담 또는 추가 자료를 요청할 수 있습니다.',
      '워드 또는 한글 서식에 상담 내용을 작성하거나 PDF를 인쇄해 작성해 주세요.',
      '작성한 신청서를 이메일로 보내주세요. 직원 명단은 첨부하지 않으셔도 됩니다.',
    ],
  },
  {
    title: '방문상담 요청서', category: '신청서식', date: '2026-12-03',
    description: '방문 장소와 희망 일정, 상담 내용을 작성해 보내주세요.',
    detail: '/visit-request', online: '/partnership?inquiry=visit#inquiry',
    instructions: ['기업·기관 방문상담을 요청하는 서식입니다.', '방문 장소와 희망 일정, 상담 내용을 작성해 보내주세요.', '작성한 요청서는 이메일로 보내주세요.'],
    basename: 'taejang-visit-request', filename: '태장_방문상담_요청서',
    formats: ['docx'],
  },
];
const labels = { hwp: '한글', docx: '워드', pdf: 'PDF' };
const dateTag = date => `<time datetime="${date}">${date.replaceAll('-', '.')}</time>`;
const downloadPath = (form, ext) => `/assets/downloads/${form.basename}.${ext}`;
const email = 'taejang2025@naver.com';

function renderRow(form) {
  const title = form.detail ? `<a href="${form.detail}">${form.title}</a>` : form.title;
  const badge = form.featured ? '<span class="library-priority">주요</span> ' : '';
  const downloads = form.formats.map(ext =>
    `<a href="${downloadPath(form, ext)}" download="${form.filename}.${ext}" aria-label="${form.title} ${labels[ext]} 파일 내려받기">${labels[ext]}</a>`
  ).join('');
  const online = form.online ? `<a class="library-online" href="${form.online}">온라인으로 신청 <span aria-hidden="true">→</span></a>` : '';
  return `<tr>
    <td><span class="library-category">${form.category}</span></td>
    <td><strong class="library-title">${badge}${title}</strong><p>${form.description}</p></td>
    <td><div class="library-files">${downloads}</div>${online}</td>
    <td><span class="library-date-label">등록일 </span>${dateTag(form.date)}</td>
  </tr>`;
}

async function renderDetail(form, outputRoot) {
  const attachments = await Promise.all(form.formats.map(async ext => {
    const href = downloadPath(form, ext);
    const filename = `${form.filename}.${ext}`;
    const { size } = await stat(path.join(outputRoot, href.slice(1)));
    return `<li><span class="library-attachment-name">${filename} <small>(${(size / 1024).toFixed(1)} KB)</small></span>
      <a class="library-post-button" href="${href}" download="${filename}" aria-label="${filename} 내려받기">내려받기</a></li>`;
  }));
  return `<nav class="library-crumb" aria-label="현재 위치"><a href="/">홈</a><span aria-hidden="true">›</span><a href="/library">자료실</a></nav>
    <article aria-labelledby="library-post-title">
      <header class="library-post-header">
        <h1 id="library-post-title">${form.title}</h1>
        <dl class="library-post-meta">
          <div><dt>분류</dt><dd>${form.category}</dd></div>
          <div><dt>등록일</dt><dd>${dateTag(form.date)}</dd></div>
          <div><dt>문의</dt><dd><a href="mailto:${email}">${email}</a></dd></div>
        </dl>
      </header>
      <div class="library-post-body">
        ${form.instructions.map(line => `<p>${line}</p>`).join('\n        ')}
        ${form.online ? `<p><a href="${form.online}">온라인으로 방문상담 신청</a></p>` : ''}
      </div>
      <section class="library-attachments" aria-labelledby="library-attachments-title">
        <h2 id="library-attachments-title">첨부파일</h2>
        <ul>${attachments.join('\n          ')}</ul>
      </section>
      <div class="library-post-actions"><a class="library-post-button" href="/library">목록</a></div>
    </article>`;
}

export async function renderPublicLibrary(outputRoot) {
  const latest = [...forms].sort((a, b) => b.date.localeCompare(a.date));
  const fragments = {
    'library.html': {
      'library-count': `총 <strong>${forms.length}</strong>건`,
      'library-rows': latest.map(renderRow).join('\n'),
    },
  };
  for (const form of forms) {
    fragments[`${form.detail.slice(1)}.html`] = { 'library-post': await renderDetail(form, outputRoot) };
  }
  for (const [filename, slots] of Object.entries(fragments)) {
    const file = path.join(outputRoot, filename);
    let html = await readFile(file, 'utf8');
    for (const [name, content] of Object.entries(slots)) {
      const marker = `<!-- ${name} -->`;
      if (!html.includes(marker)) throw new Error(`Missing ${name} in ${filename}`);
      html = html.replace(marker, content);
    }
    await writeFile(file, html);
  }
}
