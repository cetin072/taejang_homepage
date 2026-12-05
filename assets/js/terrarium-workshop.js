(() => {
  const find = id => document.getElementById(id);
  const cards = [...find('grid').children];
  const filters = [...document.querySelectorAll('.tabs button')];
  const more = find('moreBtn');
  let expanded = false;
  function filterCards(value) {
    cards.forEach((card, i) => {
      card.hidden = value === 'all' ? !expanded && i >= 6 : card.dataset.care !== value;
    });
    filters.forEach(button => button.setAttribute('aria-pressed', button.dataset.f === value));
    more.parentElement.hidden = value !== 'all' || expanded || cards.length <= 6;
  }
  more.hidden = false;
  filterCards('all');
  filters.forEach(button => button.onclick = () => filterCards(button.dataset.f));
  more.onclick = () => {
    expanded = true;
    filterCards('all');
    more.setAttribute('aria-expanded', 'true');
    cards[6]?.querySelector('summary').focus();
  };

  const dialog = find('dlg');
  const thumbs = find('dThumbs');
  let opener, photos, selected;
  function show(index) {
    selected = (index + photos.length) % photos.length;
    find('dMain').src = photos[selected].href;
    find('dMain').alt = find('dName').textContent + ' · ' + photos[selected].dataset.label;
    [...thumbs.children].forEach((button, i) => button.setAttribute('aria-current', i === selected));
  }
  cards.forEach(card => card.querySelector('summary').addEventListener('click', event => {
    if (!dialog.showModal) return;
    event.preventDefault();
    opener = event.currentTarget;
    find('dName').textContent = card.querySelector('h3').textContent;
    find('dPrice').textContent = card.querySelector('.price').textContent;
    find('dDesc').textContent = card.querySelector('.description').textContent;
    find('dSpec').replaceChildren(...card.querySelector('dl').cloneNode(true).children);
    const store = card.querySelector('.product-store');
    const storeButton = find('productStore');
    storeButton.hidden = !store;
    if (store) storeButton.href = store.href;
    else storeButton.removeAttribute('href');
    photos = [...card.querySelectorAll('.photos a')];
    thumbs.replaceChildren(...photos.map((photo, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', photo.textContent);
      const image = document.createElement('img');
      image.src = photo.href;
      image.alt = '';
      button.append(image);
      if (photo.dataset.label === '실물 사진') {
        const label = document.createElement('span');
        label.className = 'src';
        label.textContent = photo.dataset.label;
        button.append(label);
      }
      button.onclick = () => show(i);
      return button;
    }));
    show(0);
    dialog.showModal();
    find('dClose').focus({preventScroll:true});
  }));
  find('pv').onclick = () => show(selected - 1);
  find('nx').onclick = () => show(selected + 1);
  dialog.onkeydown = event => {
    if (event.key === 'ArrowLeft') show(selected - 1);
    if (event.key === 'ArrowRight') show(selected + 1);
  };
  find('dClose').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  dialog.onclose = () => { if (opener && !location.hash.endsWith('ask')) opener.focus({preventScroll:true}); };

  const form = find('form');
  const kinds = [...form.querySelectorAll('.kinds button')];
  const topics = ['기업·단체 주문', '원데이·정규 클래스', '기타'];
  function choose(index) {
    kinds.forEach((button, i) => button.setAttribute('aria-pressed', i === index));
    form.elements['inquiry-topic'].value = topics[index];
    find('org').classList.toggle('show', index === 0);
    find('o').disabled = index !== 0;
    find('o').required = index === 0;
  }
  choose(0);
  kinds.forEach((button, i) => button.onclick = () => choose(i));
  document.querySelectorAll('[data-kind]').forEach(link => link.onclick = () =>
    choose(kinds.findIndex(button => button.textContent === link.dataset.kind)));
  find('productAction').onclick = () => {
    dialog.close();
    choose(2);
    if (!find('m').value.trim()) find('m').value = find('dName').textContent + ' 작품 문의';
    find('c').focus();
  };
  form.addEventListener('submit', event => {
    if (form.hasAttribute('data-terrarium-preview')) event.preventDefault();
    const reply = form.elements.contact.value.trim();
    form.elements.email.value = reply.includes('@') ? reply : '';
  });
  document.querySelectorAll('.q button').forEach(button => button.onclick = () => {
    button.setAttribute('aria-expanded', button.parentElement.classList.toggle('open'));
  });
  const mobile = matchMedia('(max-width:760px)');
  function caption() {
    find('heroCap').textContent = mobile.matches ? '바위 정원' : '유목의 숲';
    document.querySelector('.hero-pic img').alt = mobile.matches ? '책상 한쪽에 놓인 바위 정원' : '원목 콘솔 위에 놓인 유목의 숲';
  }
  caption();
  mobile.addEventListener('change', caption);
})();
