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
    const photo = photos[selected];
    find('dMain').width = Number(photo.dataset.width);
    find('dMain').height = Number(photo.dataset.height);
    find('dMain').src = photo.href;
    find('photoPosition').textContent = (selected + 1) + '/' + photos.length;
    const item = thumbs.children[selected].getBoundingClientRect();
    const row = thumbs.getBoundingClientRect();
    if (item.left < row.left + 4) thumbs.scrollLeft += item.left - row.left - 4;
    if (item.right > row.right - 4) thumbs.scrollLeft += item.right - row.right + 4;
    find('dMain').alt = find('dName').textContent + ' · ' + photos[selected].dataset.label;
    [...thumbs.children].forEach((button, i) => button.setAttribute('aria-current', i === selected));
  }
  cards.forEach(card => card.querySelector('summary').addEventListener('click', event => {
    if (!dialog.showModal) return;
    event.preventDefault();
    opener = event.currentTarget;
    find('dName').textContent = card.querySelector('h3').textContent;
    find('dDesc').textContent = card.querySelector('.description').textContent;
    find('dSpec').replaceChildren(...card.querySelector('dl').cloneNode(true).children);
    const store = card.querySelector('.product-store');
    const storeButton = find('productStore');
    storeButton.hidden = !store;
    find('storeHint').hidden = !store;
    if (store) storeButton.href = store.href;
    else storeButton.removeAttribute('href');
    photos = [...card.querySelectorAll('.photos a')];
    thumbs.replaceChildren(...photos.map((photo, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', photo.textContent);
      const image = document.createElement('img');
      image.width = Number(photo.dataset.width);
      image.height = Number(photo.dataset.height);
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
    dialog.showModal();
    thumbs.scrollLeft = 0;
    show(0);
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
  dialog.onclose = () => opener?.focus({ preventScroll: true });

  const form = find('form');
  const kinds = [...form.querySelectorAll('.kinds button')];
  const topics = ['작품 주문', '기업·단체 주문', '원데이·정규 클래스', '기타'];
  function choose(index) {
    kinds.forEach((button, i) => button.setAttribute('aria-pressed', i === index));
    form.elements['inquiry-topic'].value = topics[index];
    const companyOrder = topics[index] === '기업·단체 주문';
    find('org').classList.toggle('show', companyOrder);
    find('o').disabled = !companyOrder;
    find('o').required = companyOrder;
  }
  choose(0);
  kinds.forEach((button, i) => button.onclick = () => choose(i));
  document.querySelectorAll('[data-kind]').forEach(link => link.onclick = () =>
    choose(kinds.findIndex(button => button.textContent === link.dataset.kind)));
  find('productAction').addEventListener('click', event => {
    event.preventDefault();
    opener = null;
    dialog.close();
    if (!find('m').value.trim()) find('m').value = find('dName').textContent + ' 작품 주문 문의';
    if (location.hash !== '#ask') history.pushState(null, '', '#ask');
    find('ask').scrollIntoView();
    find('c').focus({ preventScroll: true });
  });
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
