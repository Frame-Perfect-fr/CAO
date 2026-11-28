/* ================================================================
   ScenoPlan — Moteur d'Audit Réglementaire ERP (Arrêté du 25 juin 1980)
   ================================================================ */

function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Analyse la scène 2D et vérifie la conformité ERP de base :
 *  - Art. AM 18 : max 16 sièges par rangée continue (8 contre un mur/cloisons)
 *  - Dégagements sorties de secours : zone >= 1.40m (2 UP) libre devant les sorties
 *  - Accessibilité PMR : au moins 2 % ou 2 places si jauge >= 20
 *  - Moyens de secours : extincteurs / DAE / TGBT
 */
export function auditERPLayout(elements = [], bom = null) {
    const visible = elements.filter(el => !el.hidden);
    const findings = [];

    // 1. Vérification rangées de chaises (Art. AM 18 : max 16 sièges contigus)
    const chairs = visible.filter(el => el.shape === 'chair' || el.id === 'chair');
    if (chairs.length > 0) {
        const rowBuckets = new Map();
        for (const ch of chairs) {
            const rot = Math.round(((ch.rotation || 0) % 360 + 360) % 360);
            const bucketKey = (rot === 90 || rot === 270)
                ? `x:${Math.round(ch.x * 2)}`
                : `y:${Math.round(ch.y * 2)}`;
            if (!rowBuckets.has(bucketKey)) rowBuckets.set(bucketKey, []);
            rowBuckets.get(bucketKey).push(ch);
        }

        let maxContiguousBlock = 0;
        let offendingRows = 0;

        for (const row of rowBuckets.values()) {
            const rot = Math.round(((row[0].rotation || 0) % 360 + 360) % 360);
            const axis = (rot === 90 || rot === 270) ? 'y' : 'x';
            row.sort((a, b) => a[axis] - b[axis]);

            let run = 1;
            for (let i = 1; i < row.length; i++) {
                const gap = row[i][axis] - (row[i - 1][axis] + (axis === 'x' ? row[i - 1].width : row[i - 1].height));
                if (gap < 0.85) {
                    run++;
                } else {
                    if (run > maxContiguousBlock) maxContiguousBlock = run;
                    if (run > 16) offendingRows++;
                    run = 1;
                }
            }
            if (run > maxContiguousBlock) maxContiguousBlock = run;
            if (run > 16) offendingRows++;
        }

        if (maxContiguousBlock > 16) {
            findings.push({
                level: 'error',
                code: 'ERP_AM18',
                title: `Bloc de ${maxContiguousBlock} sièges contigus (Art. AM 18)`,
                detail: `${offendingRows} rangée(s) dépassent 16 sièges sans allée d'évacuation >= 0,90 m.`
            });
        } else {
            findings.push({
                level: 'ok',
                code: 'ERP_AM18',
                title: `Rangées conformes Art. AM 18 (max ${maxContiguousBlock}/16 sièges)`,
                detail: 'Aucun bloc de chaises continu ne dépasse le seuil réglementaire.'
            });
        }
    }

    // 2. Dégagement devant les sorties de secours (>= 1.40m / 2 UP)
    const exits = visible.filter(el => el.id === 'exit-sign' || el.id === 'baes-exit');
    const obstacles = visible.filter(el =>
        !el.isZone &&
        el.category !== 'zone' &&
        el.shape !== 'carpet' &&
        el.shape !== 'carpet-circle' &&
        el.shape !== 'polygon' &&
        el.shape !== 'text' &&
        el.shape !== 'cable' &&
        el.id !== 'exit-sign' &&
        el.id !== 'baes-exit' &&
        el.id !== 'fire-lane'
    );

    let blockedExits = 0;
    for (const ex of exits) {
        const clearanceBox = {
            x: ex.x - 0.4,
            y: ex.y - 0.4,
            w: (ex.width || 0.6) + 0.8,
            h: (ex.height || 0.2) + 1.4
        };
        const hasObstacle = obstacles.some(ob => rectsOverlap(clearanceBox, {
            x: ob.x,
            y: ob.y,
            w: ob.width || 0.4,
            h: ob.height || 0.4
        }));
        if (hasObstacle) blockedExits++;
    }

    if (exits.length === 0 && visible.length >= 6) {
        findings.push({
            level: 'warn',
            code: 'ERP_EXITS_MISSING',
            title: 'Aucune sortie de secours matérialisée',
            detail: 'Ajoutez des panneaux « Sortie secours » ou BAES pour vérifier les dégagements 1,40 m (2 UP).'
        });
    } else if (blockedExits > 0) {
        findings.push({
            level: 'error',
            code: 'ERP_EXIT_BLOCKED',
            title: `${blockedExits} sortie(s) de secours encombrée(s)`,
            detail: 'Un élément empiète dans la zone de dégagement réglementaire (1,40 m devant la sortie).'
        });
    } else if (exits.length > 0) {
        findings.push({
            level: 'ok',
            code: 'ERP_EXITS_CLEAR',
            title: `${exits.length} sortie(s) dégagée(s) (>= 1,40 m)`,
            detail: 'Aucun obstacle détecté dans les zones de sortie.'
        });
    }

    // 3. Accessibilité PMR
    const totalSeats = bom ? bom.totalSeats : chairs.length;
    const pmrCount = visible.filter(el => el.id === 'pmr-seat').length;
    if (totalSeats >= 20) {
        const requiredPmr = Math.max(2, Math.ceil(totalSeats * 0.02));
        if (pmrCount < requiredPmr) {
            findings.push({
                level: 'warn',
                code: 'ERP_PMR',
                title: `Places PMR insuffisantes (${pmrCount}/${requiredPmr})`,
                detail: `Pour ${totalSeats} places assises, prévoir au moins ${requiredPmr} emplacements PMR (0,80 × 1,30 m).`
            });
        } else {
            findings.push({
                level: 'ok',
                code: 'ERP_PMR',
                title: `Quota PMR respecté (${pmrCount}/${requiredPmr})`,
                detail: 'Capacité d\'accueil PMR adaptée à la jauge.'
            });
        }
    }

    // 4. Équipements sécurité & coupure énergie
    const hasExtinguisher = visible.some(el => el.id === 'fire-extinguisher');
    const hasPowerWork = bom && bom.totalPowerWatts > 0;
    const hasTGBT = visible.some(el => el.id === 'tgbt-panel' || el.id === 'power-box');

    if (visible.length >= 10 && !hasExtinguisher) {
        findings.push({
            level: 'warn',
            code: 'ERP_EXTINGUISHER',
            title: 'Aucun extincteur placé sur le plan',
            detail: 'Pensez à positionner au moins 1 extincteur près des accès / scène / régie.'
        });
    }
    if (hasPowerWork && !hasTGBT) {
        findings.push({
            level: 'warn',
            code: 'ERP_TGBT',
            title: `Distribution électrique non placée (${bom.totalKilowatts.toFixed(2)} kW)`,
            detail: 'Ajoutez un coffret TGBT ou boîtier électrique pour localiser la coupure d\'urgence.'
        });
    }

    const errorsCount = findings.filter(f => f.level === 'error').length;
    const warnsCount = findings.filter(f => f.level === 'warn').length;
    const overallStatus = errorsCount > 0 ? 'error' : (warnsCount > 0 ? 'warn' : 'ok');

    return {
        status: overallStatus,
        errorsCount,
        warnsCount,
        findings
    };
}
