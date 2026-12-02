/* ================================================================
   ScenoPlan — Bill of Materials (BOM), Power Balance & Technical Sheets
   ================================================================ */

import { FURNITURE_LIBRARY } from '../catalog/furniture-data.js';

const CATALOG_ELECTRICAL_MAP = (() => {
    const map = new Map();
    Object.values(FURNITURE_LIBRARY).forEach(cat => {
        if (cat && Array.isArray(cat.items)) {
            cat.items.forEach(item => {
                if (item.powerWatts || item.outletsNeeded || item.outletsProvided || item.rj45Needed || item.rj45Provided) {
                    map.set(item.id, {
                        powerWatts: item.powerWatts || 0,
                        outletsNeeded: item.outletsNeeded || 0,
                        outletsProvided: item.outletsProvided || 0,
                        rj45Needed: item.rj45Needed || 0,
                        rj45Provided: item.rj45Provided || 0
                    });
                }
            });
        }
    });
    return map;
})();

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, m => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
}

function safeCssColor(raw) {
    if (typeof raw !== 'string') return '#4A607A';
    const trimmed = raw.trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(trimmed) ? trimmed : '#4A607A';
}

export function escapeCSVCell(raw) {
    let str = raw === null || raw === undefined ? '' : String(raw);
    if (/^[=+\-@\t\r]/.test(str)) {
        str = "'" + str;
    }
    return `"${str.replace(/"/g, '""')}"`;
}

function computeCableLength(el) {
    if (Array.isArray(el.points) && el.points.length >= 2) {
        let len = 0;
        for (let i = 1; i < el.points.length; i++) {
            len += Math.hypot(el.points[i].x - el.points[i - 1].x, el.points[i].y - el.points[i - 1].y);
        }
        return len;
    }
    return Math.max(el.width || 0, el.height || 0);
}

export function computeBOMInventory(elements, sceneWidth, sceneHeight) {
    const inventory = {};
    let totalItems = 0;
    let totalSeats = 0;
    let totalLinear = 0;
    let totalCableLinear = 0;
    let totalOccupiedArea = 0;
    let totalPowerWatts = 0;
    let totalOutletsNeeded = 0;
    let totalOutletsProvided = 0;
    let totalRj45Needed = 0;
    let totalRj45Provided = 0;

    for (const el of elements) {
        if (el.hidden) continue;
        totalItems++;

        if (el.shape === 'chair' || el.category === 'chairs' || (el.id && el.id.startsWith('chair'))) {
            totalSeats++;
        } else if (el.seats && typeof el.seats === 'number') {
            totalSeats += el.seats;
        }

        const isCable = el.shape === 'cable' || el.category === 'cables';
        const isLinear = el.isWall || isCable || el.shape === 'barrier' || el.shape === 'fence' ||
            (el.id && (el.id.includes('barrier') || el.id.includes('vauban') || el.id.includes('heras') || el.id.includes('wall')));
        const length = isCable ? computeCableLength(el) : Math.max(el.width || 0, el.height || 0);
        if (isCable) {
            totalCableLinear += length;
        } else if (isLinear) {
            totalLinear += length;
        }

        const isNonFloorObstacle = el.isZone === true ||
            el.category === 'zone' ||
            el.shape === 'carpet' ||
            el.shape === 'carpet-circle' ||
            el.shape === 'polygon' ||
            el.shape === 'text' ||
            isCable;

        const area = isNonFloorObstacle ? 0 : (el.width || 0) * (el.height || 0);
        totalOccupiedArea += area;

        const catElec = CATALOG_ELECTRICAL_MAP.get(el.id) || {};
        const powerWatts = Number(el.powerWatts !== undefined ? el.powerWatts : (catElec.powerWatts || 0)) || 0;
        const outletsNeeded = Number(el.outletsNeeded !== undefined ? el.outletsNeeded : (catElec.outletsNeeded || 0)) || 0;
        const outletsProvided = Number(el.outletsProvided !== undefined ? el.outletsProvided : (catElec.outletsProvided || 0)) || 0;
        const rj45Needed = Number(el.rj45Needed !== undefined ? el.rj45Needed : (catElec.rj45Needed || 0)) || 0;
        const rj45Provided = Number(el.rj45Provided !== undefined ? el.rj45Provided : (catElec.rj45Provided || 0)) || 0;

        totalPowerWatts += powerWatts;
        totalOutletsNeeded += outletsNeeded;
        totalOutletsProvided += outletsProvided;
        totalRj45Needed += rj45Needed;
        totalRj45Provided += rj45Provided;

        const wVal = (el.width || 0).toFixed(2);
        const hVal = (el.height || 0).toFixed(2);
        const key = `${el.id || el.shape}_${wVal}x${hVal}`;

        if (!inventory[key]) {
            let techCat = el.category || 'Mobilier';
            if (isCable) {
                techCat = 'Câblage & Réseau';
            } else if (el.isWall || el.shape === 'barrier' || el.shape === 'fence' || techCat === 'barriers' || techCat === 'safety') {
                techCat = 'Cloisons & Sécurité';
            } else if (techCat === 'chairs') {
                techCat = 'Assises';
            } else if (techCat === 'tables') {
                techCat = 'Tables';
            } else if (techCat === 'scene') {
                techCat = 'Scène & Structures';
            } else if (techCat === 'tech' || techCat === 'production') {
                techCat = 'Audiovisuel & Énergie';
            } else if (techCat === 'deco') {
                techCat = 'Décoration';
            } else if (techCat === 'characters' || techCat === 'people') {
                techCat = 'Personnel & Public';
            }

            inventory[key] = {
                id: el.id || el.shape,
                name: el.description || el.name || el.id || 'Élément',
                category: techCat,
                width: el.width || 0,
                height: el.height || 0,
                color: safeCssColor(el.color),
                shape: el.shape,
                isLinear,
                isCable,
                powerWattsUnit: powerWatts,
                totalPowerWatts: 0,
                totalOutletsNeeded: 0,
                totalOutletsProvided: 0,
                totalRj45Needed: 0,
                totalRj45Provided: 0,
                count: 0,
                totalLength: 0,
                totalArea: 0,
                sampleNames: []
            };
        }

        inventory[key].count++;
        inventory[key].totalPowerWatts += powerWatts;
        inventory[key].totalOutletsNeeded += outletsNeeded;
        inventory[key].totalOutletsProvided += outletsProvided;
        inventory[key].totalRj45Needed += rj45Needed;
        inventory[key].totalRj45Provided += rj45Provided;
        if (isLinear) inventory[key].totalLength += length;
        inventory[key].totalArea += area;
        if (el.name && inventory[key].sampleNames.length < 3 && !inventory[key].sampleNames.includes(el.name)) {
            inventory[key].sampleNames.push(el.name);
        }
    }

    const sortedItems = Object.values(inventory).sort((a, b) => {
        if (a.category !== b.category) return a.category.localeCompare(b.category);
        return b.count - a.count;
    });

    const totalAmps230V = totalPowerWatts / 230;
    // Marge de sécurité 80 % sur ligne 16A 230V (~2944 W exploitables par circuit)
    const circuits16A = totalPowerWatts > 0 ? Math.ceil(totalPowerWatts / (16 * 230 * 0.8)) : 0;

    return {
        items: sortedItems,
        totalItems,
        totalSeats,
        totalLinear,
        totalCableLinear,
        totalOccupiedArea,
        totalPowerWatts,
        totalKilowatts: totalPowerWatts / 1000,
        totalAmps230V,
        circuits16A,
        totalOutletsNeeded,
        totalOutletsProvided,
        totalRj45Needed,
        totalRj45Provided,
        sceneWidth,
        sceneHeight,
        sceneArea: sceneWidth * sceneHeight,
        freeArea: Math.max(0, (sceneWidth * sceneHeight) - totalOccupiedArea)
    };
}

export function extractNammPosts(elements = []) {
    const postIds = new Set(['setup-gamer', 'pc-gamer', 'desktop-pc', 'tv-stand-switch', 'laptop']);
    const posts = [];
    let autoIndex = 1;

    for (const el of elements) {
        if (el.hidden) continue;
        const nameStr = String(el.name || '').trim();
        const isPost = postIds.has(el.id) || /^poste\s*\d+/i.test(nameStr);
        if (!isPost) continue;

        const label = /^poste\s*\d+/i.test(nameStr)
            ? nameStr
            : `Poste ${String(autoIndex).padStart(2, '0')}${nameStr ? ` — ${nameStr}` : ''}`;
        autoIndex++;

        posts.push({
            label,
            kind: el.id || el.shape,
            x: Number((el.x || 0).toFixed(2)),
            y: Number((el.y || 0).toFixed(2)),
            powerWatts: Number(el.powerWatts || (CATALOG_ELECTRICAL_MAP.get(el.id)?.powerWatts) || 0),
            outletsNeeded: Number(el.outletsNeeded !== undefined ? el.outletsNeeded : (CATALOG_ELECTRICAL_MAP.get(el.id)?.outletsNeeded || 0)),
            rj45Needed: Number(el.rj45Needed !== undefined ? el.rj45Needed : (CATALOG_ELECTRICAL_MAP.get(el.id)?.rj45Needed || 0))
        });
    }

    posts.sort((a, b) => a.label.localeCompare(b.label, 'fr', { numeric: true }));
    return {
        source: 'ScenoPlan',
        exportedAt: new Date().toISOString(),
        totalPosts: posts.length,
        posts
    };
}

export function downloadNammPostsJSON(elements, rawProjectName = 'Projet') {
    const payload = extractNammPosts(elements);
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const cleanName = String(rawProjectName).trim().replace(/[/\\?%*:|"<>]/g, '_').replace(/\s+/g, '_') || 'Projet';
    a.href = url;
    a.download = `Postes_namm_${cleanName}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return payload;
}

export function formatBOMCSV(bom, rawProjectName = 'Projet') {
    const projectName = String(rawProjectName).replace(/;/g, ' ').trim();
    const dateStr = new Date().toLocaleDateString('fr-FR');

    let csv = '\uFEFF';
    csv += `ScenoPlan - Nomenclature Matériel & Fiche Technique\n`;
    csv += `Projet;${escapeCSVCell(projectName)};Date;${escapeCSVCell(dateStr)}\n`;
    csv += `Surface Salle;${bom.sceneArea.toFixed(1)} m²;Emprise Mobilier;${bom.totalOccupiedArea.toFixed(1)} m²;Surface Libre;${bom.freeArea.toFixed(1)} m²\n`;
    csv += `Total Éléments Posés;${bom.totalItems};Places Assises Totales;${bom.totalSeats};Linéaire Barrières & Cloisons;${bom.totalLinear.toFixed(2)} m\n`;
    csv += `Bilan Électrique;${bom.totalKilowatts.toFixed(2)} kW (${Math.round(bom.totalAmps230V)} A @ 230V);Circuits 16A recommandés;${bom.circuits16A};Linéaire Câblage;${bom.totalCableLinear.toFixed(2)} m\n`;
    csv += `Alimentations 230V;${bom.totalOutletsNeeded} requises / ${bom.totalOutletsProvided} disponibles;Prises RJ45;${bom.totalRj45Needed} requises / ${bom.totalRj45Provided} disponibles\n\n`;

    csv += `Catégorie;Désignation;Identifiant;Dimensions Unitaires (L x P m);Quantité;Linéaire / Surface Totale;Puissance Totale (W);Alims 230V (req./dispo);RJ45 (req./dispo);Exemples d'étiquettes\n`;

    for (const item of bom.items) {
        const dimStr = `${item.width.toFixed(2)} × ${item.height.toFixed(2)}`;
        const metricStr = item.isLinear ? `${item.totalLength.toFixed(2)} m lin.` : `${item.totalArea.toFixed(2)} m²`;
        const alimStr = (item.totalOutletsNeeded || item.totalOutletsProvided) ? `${item.totalOutletsNeeded}/${item.totalOutletsProvided}` : '—';
        const rjStr = (item.totalRj45Needed || item.totalRj45Provided) ? `${item.totalRj45Needed}/${item.totalRj45Provided}` : '—';
        const samplesStr = (item.sampleNames || []).join(', ');
        csv += `${escapeCSVCell(item.category)};${escapeCSVCell(item.name)};${escapeCSVCell(item.id)};${escapeCSVCell(dimStr)};${item.count};${escapeCSVCell(metricStr)};${item.totalPowerWatts || 0};${escapeCSVCell(alimStr)};${escapeCSVCell(rjStr)};${escapeCSVCell(samplesStr)}\n`;
    }

    return csv;
}

export function downloadBOMCSVFile(bom, rawName = 'Nomenclature') {
    const csv = formatBOMCSV(bom, rawName);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const cleanName = String(rawName).trim().replace(/[/\\?%*:|"<>]/g, '_').replace(/\s+/g, '_') || 'Projet';
    a.href = url;
    a.download = `Nomenclature_${cleanName}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openBOMPrintSheet(bom, projectName = 'Mon Projet Scénographique') {
    const safeProject = escapeHtml(projectName);
    const dateStr = escapeHtml(new Date().toLocaleDateString('fr-FR', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    }));

    let rowsHtml = '';
    bom.items.forEach(item => {
        const dimStr = `${item.width.toFixed(2)} × ${item.height.toFixed(2)} m`;
        const metricStr = item.isLinear ? `${item.totalLength.toFixed(2)} m lin.` : `${item.totalArea.toFixed(2)} m²`;
        const pwrStr = item.totalPowerWatts ? `${item.totalPowerWatts} W` : '—';
        rowsHtml += `
            <tr>
                <td style="display:flex;align-items:center;gap:8px;">
                    <span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${safeCssColor(item.color)};border:1px solid rgba(0,0,0,0.2);"></span>
                    <strong>${escapeHtml(item.name)}</strong>
                </td>
                <td><span style="background:#f0f2f5;padding:2px 6px;border-radius:3px;font-size:10px;">${escapeHtml(item.category)}</span></td>
                <td style="font-family:monospace;font-size:11px;">${escapeHtml(dimStr)}</td>
                <td style="text-align:center;font-weight:bold;font-size:13px;color:#1a365d;">${Number(item.count) || 0}</td>
                <td style="text-align:right;font-family:monospace;">${escapeHtml(metricStr)}</td>
                <td style="text-align:right;font-family:monospace;">${escapeHtml(pwrStr)}</td>
            </tr>
        `;
    });

    const printWin = window.open('', '_blank');
    if (!printWin) {
        alert("Veuillez autoriser les fenêtres pop-up pour imprimer la fiche technique.");
        return;
    }

    printWin.document.write(`
        <!DOCTYPE html>
        <html lang="fr">
        <head>
            <meta charset="UTF-8">
            <title>Fiche Technique & Nomenclature - ${safeProject}</title>
            <style>
                @page { size: A4 landscape; margin: 12mm; }
                body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1a202c; margin: 0; padding: 15px; font-size: 11px; background: #fff; }
                .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #2d3748; padding-bottom: 10px; margin-bottom: 12px; }
                .title { font-size: 18px; font-weight: 700; margin: 0 0 4px 0; color: #1a365d; }
                .subtitle { font-size: 11px; color: #718096; margin: 0; }
                .meta { text-align: right; font-size: 10.5px; color: #4a5568; line-height: 1.4; }
                .kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin-bottom: 15px; }
                .kpi { border: 1px solid #e2e8f0; background: #f7fafc; border-radius: 6px; padding: 8px; text-align: center; }
                .kpi-val { font-size: 15px; font-weight: 700; color: #2b6cb0; }
                .kpi-lbl { font-size: 9px; text-transform: uppercase; color: #718096; margin-top: 2px; font-weight: 600; }
                table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
                th { background: #edf2f7; text-align: left; padding: 7px 8px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 2px solid #cbd5e0; color: #4a5568; }
                td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
                tr:nth-child(even) td { background: #fcfdfd; }
                .signatures { display: flex; justify-content: space-between; margin-top: 25px; page-break-inside: avoid; }
                .sig-box { width: 44%; border: 1px dashed #a0aec0; border-radius: 6px; padding: 10px 12px; min-height: 60px; font-size: 10px; color: #4a5568; background: #fafafa; }
            </style>
        </head>
        <body>
            <div class="header">
                <div>
                    <h1 class="title">📋 Fiche Technique & Nomenclature Matériel</h1>
                    <p class="subtitle">ScenoPlan — Conception Scénographique & Fiches Prestataires</p>
                </div>
                <div class="meta">
                    <div><strong>Projet :</strong> ${safeProject}</div>
                    <div><strong>Édité le :</strong> ${dateStr}</div>
                    <div><strong>Salle / Scène :</strong> ${Number(bom.sceneWidth).toFixed(1)}m × ${Number(bom.sceneHeight).toFixed(1)}m (${Number(bom.sceneArea).toFixed(0)} m²)</div>
                </div>
            </div>

            <div class="kpis">
                <div class="kpi"><div class="kpi-val">${bom.totalItems}</div><div class="kpi-lbl">Matériel Posé</div></div>
                <div class="kpi"><div class="kpi-val">${bom.totalSeats}</div><div class="kpi-lbl">Places Assises</div></div>
                <div class="kpi"><div class="kpi-val">${bom.totalLinear.toFixed(1)} m</div><div class="kpi-lbl">Barrières / Murs</div></div>
                <div class="kpi"><div class="kpi-val">${bom.totalOccupiedArea.toFixed(1)} m²</div><div class="kpi-lbl">Emprise Sol</div></div>
                <div class="kpi"><div class="kpi-val">${bom.freeArea.toFixed(1)} m²</div><div class="kpi-lbl">Surface Libre</div></div>
                <div class="kpi"><div class="kpi-val">${bom.totalKilowatts.toFixed(2)} kW</div><div class="kpi-lbl">${bom.circuits16A} circuits 16A</div></div>
            </div>

            <table>
                <thead>
                    <tr>
                        <th>Désignation Matériel</th>
                        <th>Catégorie</th>
                        <th>Dimensions (L × P)</th>
                        <th style="text-align:center;">Quantité</th>
                        <th style="text-align:right;">Linéaire / Surface</th>
                        <th style="text-align:right;">Puissance</th>
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>

            <div class="signatures">
                <div class="sig-box"><strong>Régie Générale / Responsable Technique</strong><br>Nom, date et signature pour accord :</div>
                <div class="sig-box"><strong>Prestataire Audiovisuel / Fournisseur Mobilier</strong><br>Bon de prise en charge et livraison :</div>
            </div>
        </body>
        </html>
    `);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => printWin.print(), 300);
}
