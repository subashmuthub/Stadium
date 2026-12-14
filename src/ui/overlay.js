import { renderTicketQrSvg } from './qr.js';

export function createUiOverlay(preset, callbacks) {
  const isPhone = preset.isPhone;
  document.body.classList.toggle('is-phone', isPhone);
  document.body.classList.toggle('is-laptop', !isPhone);

  const elBackBtn = document.getElementById('btn-back');
  const elBreadcrumbs = document.getElementById('breadcrumbs');
  const elSoundBtn = document.getElementById('btn-sound');
  const elSoundLabel = document.getElementById('sound-label');
  const elSoundIconOff = document.getElementById('icon-sound-off');
  const elSoundIconOn = document.getElementById('icon-sound-on');
  const elRefreshLaptop = document.getElementById('btn-refresh-laptop');
  const elRefreshPhone = document.getElementById('btn-refresh-phone');
  const elLiveChip = document.getElementById('live-screens-chip');

  const elStandChip = document.getElementById('stand-chip');
  const elBlockChip = document.getElementById('block-chip');
  const elSeatChip = document.getElementById('seat-chip');

  const elTicketCard = document.getElementById('ticket-card');
  const elTicketImg = document.getElementById('ticket-view-img');
  const elTicketTier = document.getElementById('ticket-tier');
  const elTicketBlock = document.getElementById('ticket-block');
  const elTicketRow = document.getElementById('ticket-row');
  const elTicketSeat = document.getElementById('ticket-seat');
  const elTicketGate = document.getElementById('ticket-gate');
  const elTicketPrice = document.getElementById('ticket-price');
  const elUpgradeBtn = document.getElementById('btn-upgrade');
  const elKeepBtn = document.getElementById('btn-keep');

  const elViewSummary = document.getElementById('view-summary');
  const elViewSub = document.getElementById('view-summary-sub');
  const elViewTier = document.getElementById('view-summary-tier');
  const elViewPrice = document.getElementById('view-summary-price');
  const elViewActions = document.getElementById('view-actions');
  const elConfirmBtn = document.getElementById('btn-confirm-ticket');
  const elOtherSeatBtn = document.getElementById('btn-other-seat');

  const elConfirmModal = document.getElementById('confirm-modal');
  const elConfirmQr = document.getElementById('confirm-qr');
  const elConfirmMeta = document.getElementById('confirm-meta');
  const elConfirmDone = document.getElementById('btn-confirm-done');

  const elHint = document.getElementById('bottom-hint');

  elBackBtn.addEventListener('click', () => callbacks.onBack());
  elUpgradeBtn.addEventListener('click', () => callbacks.onUpgrade());
  elKeepBtn.addEventListener('click', () => callbacks.onKeepSeat());
  elConfirmBtn.addEventListener('click', () => callbacks.onConfirmTicket());
  elOtherSeatBtn.addEventListener('click', () => callbacks.onChooseAnother());
  elConfirmDone.addEventListener('click', () => callbacks.onConfirmDone());

  elSoundBtn.addEventListener('click', () => {
    const on = callbacks.onToggleSound();
    elSoundBtn.classList.toggle('active', on);
    elSoundLabel.textContent = on ? 'Sound on' : 'Sound off';
    elSoundIconOff.hidden = on;
    elSoundIconOn.hidden = !on;
  });

  const handleRefresh = () => {
    const pre = document.getElementById('preloader');
    const bar = document.getElementById('preloader-bar');
    if (bar) bar.style.transform = 'scaleX(0.08)';
    if (pre) {
      pre.classList.remove('is-hidden');
      pre.style.opacity = '1';
      pre.style.pointerEvents = 'all';
    }
    requestAnimationFrame(() => {
      setTimeout(() => window.location.reload(), 40);
    });
  };
  elRefreshLaptop?.addEventListener('click', handleRefresh);
  elRefreshPhone?.addEventListener('click', handleRefresh);

  // Update live screen badge count
  elLiveChip.querySelector('.live-count').textContent = `14 live screens`;

  function setBreadcrumbs(items) {
    elBreadcrumbs.innerHTML = '';
    items.forEach((item, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'crumb-sep';
        sep.textContent = '›';
        elBreadcrumbs.appendChild(sep);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'crumb-btn' + (idx === items.length - 1 ? ' is-current' : '');
      btn.textContent = item.label;
      if (item.onClick && idx < items.length - 1) {
        btn.addEventListener('click', item.onClick);
      } else {
        btn.disabled = true;
      }
      elBreadcrumbs.appendChild(btn);
    });
    elBreadcrumbs.scrollLeft = elBreadcrumbs.scrollWidth;
  }

  function positionFloatingCard(el, screenX, screenY) {
    if (isPhone) {
      el.style.left = '';
      el.style.top = '';
      return;
    }
    const pad = 16;
    const w = el.offsetWidth || 240;
    const h = el.offsetHeight || 84;
    const left = Math.min(Math.max(screenX + 18, pad), window.innerWidth - w - pad);
    const top = Math.min(Math.max(screenY - h * 0.5, 96), window.innerHeight - h - 76);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  function showStandChip(stats, sx, sy) {
    if (!stats) {
      elStandChip.hidden = true;
      return;
    }
    elStandChip.textContent = `${stats.standName} · ${stats.availableSeats.toLocaleString()} left · from €${stats.minPrice}`;
    elStandChip.hidden = false;
    positionFloatingCard(elStandChip, sx, sy);
  }

  function showBlockChip(block, sx, sy) {
    if (!block) {
      elBlockChip.hidden = true;
      return;
    }
    elBlockChip.querySelector('.chip-kicker').textContent = `${block.standName.toUpperCase()} · ${block.tierName.toUpperCase()}`;
    elBlockChip.querySelector('.chip-title').textContent = `Block ${block.blockCode}`;
    elBlockChip.querySelector('.chip-left').textContent = `${block.availableSeats.toLocaleString()} left`;
    elBlockChip.querySelector('.chip-price').textContent = `${block.price}`;
    elBlockChip.hidden = false;
    positionFloatingCard(elBlockChip, sx, sy);
  }

  function showSeatChip(seat, sx, sy) {
    if (!seat) {
      elSeatChip.hidden = true;
      return;
    }
    elSeatChip.textContent = seat.taken ? 'Taken' : `Row ${seat.row} · Seat ${seat.seatNum}`;
    elSeatChip.classList.toggle('is-taken', seat.taken);
    elSeatChip.hidden = false;
    positionFloatingCard(elSeatChip, sx, sy);
  }

  function showTicketCard({ tierLabel, blockLabel, row, seat, gate, price, upgradeDiff, isSkybox, previewUrl }) {
    elTicketTier.textContent = tierLabel;
    elTicketBlock.textContent = blockLabel;
    elTicketRow.textContent = String(row);
    elTicketSeat.textContent = String(seat);
    elTicketGate.textContent = gate;
    elTicketPrice.textContent = String(price);
    if (previewUrl) elTicketImg.src = previewUrl;

    if (isSkybox) {
      elUpgradeBtn.textContent = 'View from skybox';
      elKeepBtn.textContent = 'Back to seat';
    } else {
      elUpgradeBtn.textContent = `Upgrade · +€${upgradeDiff}`;
      elKeepBtn.textContent = 'Keep my seat';
    }
    elTicketCard.hidden = false;
  }

  function setTicketPreviewImage(url) {
    if (url) elTicketImg.src = url;
  }

  function showViewOverlay({ subLabel, tierLabel, price }) {
    elViewSub.textContent = subLabel;
    elViewTier.textContent = tierLabel;
    elViewPrice.textContent = String(price);
    elViewSummary.hidden = false;
    elViewActions.hidden = false;
  }

  function showConfirmModal(ticket) {
    const payload = `MATCHDAY|AMS-MAAS|${ticket.blockLabel}|R${ticket.row}|S${ticket.seat}|G${ticket.gate}|EUR${ticket.price}`;
    elConfirmQr.innerHTML = renderTicketQrSvg(payload);
    elConfirmMeta.innerHTML = `
      <div class="confirm-kicker">${ticket.tierLabel}</div>
      <div class="confirm-main">${ticket.blockLabel} · Row ${ticket.row} · Seat ${ticket.seat}</div>
      <div class="confirm-sub">Gate ${ticket.gate} · AMS United vs Maas City FC · €${ticket.price}</div>
    `;
    elConfirmModal.hidden = false;
  }

  function hideConfirmModal() {
    elConfirmModal.hidden = true;
  }

  function setMode(mode, ctx = {}) {
    elStandChip.hidden = true;
    elBlockChip.hidden = true;
    elSeatChip.hidden = true;
    elTicketCard.hidden = true;
    elViewSummary.hidden = true;
    elViewActions.hidden = true;

    elBackBtn.hidden = mode === 'AERIAL';

    if (mode === 'AERIAL') {
      setBreadcrumbs([{ label: 'Stadium' }]);
      elHint.textContent = isPhone
        ? 'Tap a stand to see availability · Tap again to fly in'
        : 'Hover a stand to see availability · Click to fly in · Drag to orbit';
    } else if (mode === 'STAND') {
      setBreadcrumbs([
        { label: 'Stadium', onClick: () => callbacks.goAerial() },
        { label: ctx.standName },
      ]);
      elHint.textContent = isPhone
        ? 'Tap a block for prices · Tap again to zoom in'
        : 'Hover a block to see prices · Click to zoom in · Scroll to zoom';
    } else if (mode === 'BLOCK') {
      setBreadcrumbs([
        { label: 'Stadium', onClick: () => callbacks.goAerial() },
        { label: ctx.standName, onClick: () => callbacks.goStand(ctx.standId) },
        { label: `Block ${ctx.blockCode}` },
      ]);
      elHint.textContent = isPhone
        ? 'Tap a seat to preview · Tap again to pick · Blue = taken'
        : 'Pick your seat · Blue seats are taken · Click another block to move';
    } else if (mode === 'SEAT') {
      setBreadcrumbs([
        { label: 'Stadium', onClick: () => callbacks.goAerial() },
        { label: ctx.standName, onClick: () => callbacks.goStand(ctx.standId) },
        { label: `Block ${ctx.blockCode}`, onClick: () => callbacks.goBlock(ctx.blockIdx) },
        { label: `Row ${ctx.row} · Seat ${ctx.seat}` },
      ]);
      elHint.textContent = 'Upgrade to a skybox, or keep your seat to see the view';
    } else if (mode === 'SKYBOX') {
      setBreadcrumbs([
        { label: 'Stadium', onClick: () => callbacks.goAerial() },
        { label: 'Hospitality', onClick: () => callbacks.goBack() },
        { label: 'Skybox 18 · Seat 6' },
      ]);
      elHint.textContent = 'Skybox 18 · Front row · Seat 6 · €250';
    } else if (mode === 'VIEW') {
      const crumbs = ctx.isSkybox
        ? [
            { label: 'Stadium', onClick: () => callbacks.goAerial() },
            { label: 'Hospitality', onClick: () => callbacks.goBack() },
            { label: 'Skybox 18 · Seat 6' },
          ]
        : [
            { label: 'Stadium', onClick: () => callbacks.goAerial() },
            { label: ctx.standName, onClick: () => callbacks.goStand(ctx.standId) },
            { label: `Block ${ctx.blockCode}`, onClick: () => callbacks.goBlock(ctx.blockIdx) },
            { label: `Row ${ctx.row} · Seat ${ctx.seat}` },
          ];
      setBreadcrumbs(crumbs);
      elHint.textContent = isPhone
        ? 'Drag to look around · Pinch to zoom'
        : 'Drag to look around · Scroll to zoom';
    }
  }

  return {
    setMode,
    showStandChip,
    showBlockChip,
    showSeatChip,
    showTicketCard,
    setTicketPreviewImage,
    showViewOverlay,
    showConfirmModal,
    hideConfirmModal,
  };
}
