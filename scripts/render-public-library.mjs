import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Maintained here in publication order for dates that tie. Both pages ship as HTML.
const forms = [
  {
    title: '공동출자 참여 상담 신청서', category: '신청서식', date: '2026-12-03',
    description: '태장과의 공동출자를 검토하는 기업을 위한 양식입니다.',
    featured: true, detail: '/joint-investment-consultation',
    basename: 'joint-investment-consultation', filename: '태장_공동출자_참여_상담_신청서',
    formats: ['hwp', 'docx', 'pdf'],
  },
  {
    title: '방문상담 요청서', category: '신청서식', date: '2026-12-03',
    description: '방문 장소와 희망 일정, 상담 내용을 작성해 보내주세요.',
    online: '/partnership?inquiry=visit#inquiry',
    basename: 'taejang-visit-request', filename: '태장_방문상담_요청서',
    formats: ['docx'],
  },
];
const labels = { hwp: '한글', docx: '워드', pdf: 'PDF' };
const dateTag = date => `<time datetime="${date}">${date.replaceAll('-', '.')}</time>`;

function renderRow(form) {
  const title = form.detail ? `<a href="${form.detail}">${form.title}</a>` : form.title;
  const badge = form.featured ? '<span class="library-priority">주요</span> ' : '';
  const downloads = form.formats.map(ext =>
    `<a href="/assets/downloads/${form.basename}.${ext}" download="${form.filename}.${ext}" aria-label="${form.title} ${labels[ext]} 파일 내려받기">${labels[ext]}</a>`
  ).join('');
  const online = form.online ? `<a class="library-online" href="${form.online}">온라인으로 신청 <span aria-hidden="true">→</span></a>` : '';
  return `<tr>
    <td><span class="library-category">${form.category}</span></td>
    <td><strong class="library-title">${badge}${title}</strong><p>${form.description}</p></td>
    <td><div class="library-files">${downloads}</div>${online}</td>
    <td><span class="library-date-label">등록일 </span>${dateTag(form.date)}</td>
  </tr>`;
}

export async function renderPublicLibrary(outputRoot) {
  const latest = [...forms].sort((a, b) => b.date.localeCompare(a.date));
  const fragments = {
    'library.html': {
      'library-count': `총 <strong>${forms.length}</strong>건`,
      'library-rows': latest.map(renderRow).join('\n'),
    },
    'index.html': {
      'library-latest': latest.slice(0, 3).map(form =>
        `<li><a href="/library">${form.title}</a>${dateTag(form.date)}</li>`
      ).join('\n'),
    },
  };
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
