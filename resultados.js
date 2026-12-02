'use strict';

const statusLine = document.getElementById('drawStatus');
const winners = document.getElementById('drawWinners');
const pesos = new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP' });
const awardNames = { instant:'Raspe instantáneo', complementary:'Sorteo complementario', year_end:'Sorteo de fin de año' };

async function loadResults() {
  try {
    const response = await fetch('/api/draw-results',{ cache:'no-store' });
    if (!response.ok) throw Error('results_unavailable');
    const result = await response.json();
    if (result.state !== 'published') {
      statusLine.textContent = 'Publicaremos los resultados aquí a más tardar el 2 de enero de 2027.';
      return;
    }
    for (const award of result.winners) {
      const row = document.createElement('li');
      row.textContent = `${pesos.format(award.amount)} · ${awardNames[award.mode]} · ${award.code}`;
      winners.append(row);
    }
    statusLine.textContent = result.winners.length ? 'Estos son los códigos de los raspes ganadores.' : 'No hubo raspes válidos para adjudicar los premios.';
    winners.hidden = !result.winners.length;
  } catch { statusLine.textContent = 'No pudimos cargar los resultados. Vuelve a intentarlo en un momento.'; }
}

loadResults();
