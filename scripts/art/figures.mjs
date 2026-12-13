// Articulated pedestrians, cyclists, and the Stride Clone runner.
// Designed in working coordinates (960x540); caller scales by 2x for 1920x1080 rendering.

function limb(ctx, x1, y1, x2, y2, width, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function drawGroundShadow(ctx, cx, footY, rx, ry, maskOnly) {
  ctx.save();
  ctx.translate(cx + rx * 0.22, footY + 1.5);
  ctx.fillStyle = maskOnly ? '#FFFFFF' : 'rgba(22, 18, 15, 0.28)';
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawPedestrian(ctx, spec, x, footY, height, phase, dir, maskOnly = false) {
  const s = height / 116; // normalize to mid-lane height 116
  const walk = Math.sin(phase);
  const walkOpp = Math.sin(phase + Math.PI);
  const bounce = Math.abs(Math.cos(phase)) * 2.4 * s;
  const hipY = footY - 56 * s - bounce;
  const shoulderY = footY - 94 * s - bounce;
  const headY = footY - 107 * s - bounce;

  const skin = maskOnly ? '#FFFFFF' : spec.skin;
  const coat = maskOnly ? '#FFFFFF' : spec.coat;
  const coatDark = maskOnly ? '#FFFFFF' : spec.coatDark;
  const pants = maskOnly ? '#FFFFFF' : spec.pants;
  const hair = maskOnly ? '#FFFFFF' : spec.hair;
  const scarf = maskOnly ? '#FFFFFF' : spec.scarf;
  const bag = maskOnly ? '#FFFFFF' : spec.bag;
  const shoe = maskOnly ? '#FFFFFF' : spec.shoe;

  // Oblique afternoon contact shadow
  drawGroundShadow(ctx, x, footY, 17 * s, 5.2 * s, maskOnly);

  ctx.save();
  if (maskOnly) {
    ctx.strokeStyle = '#FFFFFF';
    ctx.fillStyle = '#FFFFFF';
  }

  // Compute leg joints
  const backStride = walkOpp * 16 * s * dir;
  const frontStride = walk * 16 * s * dir;
  const backLift = Math.max(0, -Math.cos(phase + Math.PI)) * 6 * s;
  const frontLift = Math.max(0, -Math.cos(phase)) * 6 * s;

  const backKneeX = x + backStride * 0.55 + dir * 3 * s;
  const backKneeY = hipY + 27 * s - backLift * 0.4;
  const backFootX = x + backStride;
  const backFootY = footY - 3 * s - backLift;

  const frontKneeX = x + frontStride * 0.55 + dir * 3 * s;
  const frontKneeY = hipY + 27 * s - frontLift * 0.4;
  const frontFootX = x + frontStride;
  const frontFootY = footY - 3 * s - frontLift;

  // Back arm
  const backArmX = x + walk * 13 * s * dir;
  const backArmY = shoulderY + 34 * s;
  limb(ctx, x - dir * 2 * s, shoulderY + 4 * s, backArmX, backArmY, 7.5 * s, coatDark);
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.arc(backArmX, backArmY + 1 * s, 3.2 * s, 0, Math.PI * 2);
  ctx.fill();

  // Back leg
  limb(ctx, x - dir * 2 * s, hipY, backKneeX, backKneeY, 9.5 * s, pants);
  limb(ctx, backKneeX, backKneeY, backFootX, backFootY, 8 * s, pants);
  ctx.fillStyle = shoe;
  ctx.beginPath();
  ctx.ellipse(backFootX + dir * 3 * s, backFootY + 1.5 * s, 6.2 * s, 3.2 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  // Front leg
  limb(ctx, x + dir * 2 * s, hipY, frontKneeX, frontKneeY, 9.8 * s, pants);
  limb(ctx, frontKneeX, frontKneeY, frontFootX, frontFootY, 8.2 * s, pants);
  ctx.fillStyle = shoe;
  ctx.beginPath();
  ctx.ellipse(frontFootX + dir * 3 * s, frontFootY + 1.5 * s, 6.4 * s, 3.2 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  // Coat / Torso silhouette
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.moveTo(x - 10 * s, shoulderY);
  ctx.lineTo(x + 10 * s, shoulderY);
  const hemW = spec.longCoat ? 15 * s : 12 * s;
  const hemY = spec.longCoat ? hipY + 18 * s : hipY + 6 * s;
  ctx.lineTo(x + hemW - dir * 2 * s, hemY);
  ctx.lineTo(x - hemW - dir * 2 * s, hemY);
  ctx.closePath();
  ctx.fill();

  // Subtle lapel/fold line for texture
  if (!maskOnly) {
    ctx.strokeStyle = coatDark;
    ctx.lineWidth = 1.4 * s;
    ctx.beginPath();
    ctx.moveTo(x + dir * 2 * s, shoulderY + 3 * s);
    ctx.lineTo(x + dir * 1 * s, hemY - 2 * s);
    ctx.stroke();
  }

  // Messenger / Tote bag
  if (spec.hasBag) {
    const bx = x - dir * 10 * s;
    const by = hipY - 2 * s;
    if (!maskOnly) {
      ctx.strokeStyle = bag;
      ctx.lineWidth = 2.2 * s;
      ctx.beginPath();
      ctx.moveTo(x + dir * 5 * s, shoulderY + 2 * s);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.fillStyle = bag;
    ctx.beginPath();
    ctx.roundRect(bx - 7 * s, by, 14 * s, 16 * s, 2.5 * s);
    ctx.fill();
  }

  // Scarf
  if (spec.hasScarf) {
    ctx.fillStyle = scarf;
    ctx.beginPath();
    ctx.roundRect(x - 7 * s, shoulderY - 3 * s, 14 * s, 6.5 * s, 3 * s);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - dir * 4 * s, shoulderY + 2 * s);
    ctx.lineTo(x - dir * 11 * s, shoulderY + 14 * s);
    ctx.lineTo(x - dir * 6 * s, shoulderY + 15 * s);
    ctx.lineTo(x - dir * 1 * s, shoulderY + 3 * s);
    ctx.closePath();
    ctx.fill();
  }

  // Front arm
  const frontArmX = x + walkOpp * 13 * s * dir;
  const frontArmY = shoulderY + 34 * s;
  limb(ctx, x + dir * 3 * s, shoulderY + 4 * s, frontArmX, frontArmY, 7.8 * s, coat);
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.arc(frontArmX, frontArmY + 1 * s, 3.3 * s, 0, Math.PI * 2);
  ctx.fill();

  // Head & Hair / Hat
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.arc(x + dir * 1.5 * s, headY, 8.2 * s, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.arc(x + dir * 0.5 * s, headY - 2.2 * s, 8.6 * s, Math.PI * 0.95, Math.PI * 2.12);
  ctx.lineTo(x - dir * 6.5 * s, headY + 2 * s);
  ctx.closePath();
  ctx.fill();

  if (spec.hasHat) {
    ctx.fillStyle = maskOnly ? '#FFFFFF' : spec.hatColor;
    ctx.beginPath();
    ctx.ellipse(x + dir * 1.5 * s, headY - 6.5 * s, 11.5 * s, 2.8 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + dir * 1.5 * s, headY - 7 * s, 7.5 * s, Math.PI, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawCyclist(ctx, spec, x, footY, height, distance, dir, maskOnly = false) {
  const s = height / 148;
  const wheelR = 26 * s;
  const wheelY = footY - wheelR;
  const rearX = x - dir * 36 * s;
  const frontX = x + dir * 38 * s;
  const bbX = x - dir * 4 * s;
  const bbY = footY - 26 * s;
  const seatTubeTopX = x - dir * 14 * s;
  const seatTubeTopY = footY - 65 * s;
  const headTubeTopX = x + dir * 24 * s;
  const headTubeTopY = footY - 69 * s;
  const headTubeBotX = x + dir * 28 * s;
  const headTubeBotY = footY - 54 * s;

  const angle = (distance / (wheelR / s)) * dir;
  const crankAngle = angle * 0.72;

  const tireColor = maskOnly ? '#FFFFFF' : '#1E2024';
  const rimColor = maskOnly ? '#FFFFFF' : '#B7B9BD';
  const frameColor = maskOnly ? '#FFFFFF' : spec.bikeColor;
  const coat = maskOnly ? '#FFFFFF' : spec.coat;
  const pants = maskOnly ? '#FFFFFF' : spec.pants;
  const skin = maskOnly ? '#FFFFFF' : spec.skin;
  const hair = maskOnly ? '#FFFFFF' : spec.hair;
  const bag = maskOnly ? '#FFFFFF' : spec.bag;

  // Ground shadow under bike
  drawGroundShadow(ctx, x, footY, 54 * s, 7.5 * s, maskOnly);

  ctx.save();

  // Wheels with rotating spokes
  const drawWheel = (wx, wy) => {
    ctx.strokeStyle = tireColor;
    ctx.lineWidth = (maskOnly ? 6.5 : 5.2) * s;
    ctx.beginPath();
    ctx.arc(wx, wy, wheelR, 0, Math.PI * 2);
    ctx.stroke();

    if (!maskOnly) {
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      ctx.arc(wx, wy, wheelR - 3.4 * s, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(210, 214, 220, 0.72)';
      ctx.lineWidth = 1.1 * s;
      for (let i = 0; i < 8; i++) {
        const a = angle + (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + Math.cos(a) * (wheelR - 3.5 * s), wy + Math.sin(a) * (wheelR - 3.5 * s));
        ctx.stroke();
      }
      ctx.fillStyle = '#383B40';
      ctx.beginPath();
      ctx.arc(wx, wy, 3.6 * s, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Mask spokes/wheel interior lightly so compressed bike silhouette stays clean in mask
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(wx, wy, wheelR + 1.5 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  drawWheel(rearX, wheelY);
  drawWheel(frontX, wheelY);

  // Far leg pedaling
  const crankR = 11 * s;
  const farPedalX = bbX + Math.cos(crankAngle + Math.PI) * crankR;
  const farPedalY = bbY + Math.sin(crankAngle + Math.PI) * crankR;
  const hipX = seatTubeTopX - dir * 3 * s;
  const hipY = seatTubeTopY - 12 * s;
  const farKneeX = (hipX + farPedalX) * 0.5 + dir * 13 * s;
  const farKneeY = (hipY + farPedalY) * 0.5 - 8 * s;
  limb(ctx, hipX, hipY, farKneeX, farKneeY, 10 * s, pants);
  limb(ctx, farKneeX, farKneeY, farPedalX, farPedalY, 8.2 * s, pants);

  // Bicycle diamond frame + fork + handlebars
  ctx.strokeStyle = frameColor;
  ctx.lineWidth = (maskOnly ? 5.2 : 3.8) * s;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(rearX, wheelY);
  ctx.lineTo(bbX, bbY);
  ctx.lineTo(headTubeBotX, headTubeBotY);
  ctx.lineTo(headTubeTopX, headTubeTopY);
  ctx.lineTo(seatTubeTopX, seatTubeTopY);
  ctx.lineTo(rearX, wheelY);
  ctx.moveTo(bbX, bbY);
  ctx.lineTo(seatTubeTopX, seatTubeTopY);
  ctx.moveTo(headTubeTopX, headTubeTopY);
  ctx.lineTo(frontX, wheelY);
  ctx.stroke();

  // Handlebars & saddle
  const barX = headTubeTopX - dir * 3 * s;
  const barY = headTubeTopY - 14 * s;
  limb(ctx, headTubeTopX, headTubeTopY, barX, barY, 3.2 * s, maskOnly ? '#FFFFFF' : '#2C2F33');
  limb(ctx, seatTubeTopX, seatTubeTopY, seatTubeTopX - dir * 1 * s, seatTubeTopY - 9 * s, 3 * s, maskOnly ? '#FFFFFF' : '#2C2F33');
  ctx.fillStyle = maskOnly ? '#FFFFFF' : '#23201E';
  ctx.beginPath();
  ctx.ellipse(seatTubeTopX - dir * 2 * s, seatTubeTopY - 10 * s, 10 * s, 3.5 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  // Rider torso leaning forward
  const shoulderX = hipX + dir * 18 * s;
  const shoulderY = hipY - 38 * s;
  const headX = shoulderX + dir * 7 * s;
  const headY = shoulderY - 15 * s;

  // Backpack
  ctx.fillStyle = bag;
  ctx.beginPath();
  ctx.ellipse(
    (hipX + shoulderX) * 0.5 - dir * 11 * s,
    (hipY + shoulderY) * 0.5 - 3 * s,
    10 * s,
    16 * s,
    dir * 0.42,
    0,
    Math.PI * 2
  );
  ctx.fill();

  // Torso jacket
  limb(ctx, hipX, hipY, shoulderX, shoulderY, 21 * s, coat);

  // Rider head & helmet/cap
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.arc(headX, headY, 9.5 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.arc(headX - dir * 1 * s, headY - 3 * s, 10.2 * s, Math.PI * 0.9, Math.PI * 2.18);
  ctx.fill();

  // Rider arm to handlebar
  const elbowX = (shoulderX + barX) * 0.5 - dir * 2 * s;
  const elbowY = (shoulderY + barY) * 0.5 + 7 * s;
  limb(ctx, shoulderX, shoulderY + 3 * s, elbowX, elbowY, 9 * s, coat);
  limb(ctx, elbowX, elbowY, barX, barY, 7.5 * s, coat);

  // Near leg pedaling
  const nearPedalX = bbX + Math.cos(crankAngle) * crankR;
  const nearPedalY = bbY + Math.sin(crankAngle) * crankR;
  const nearKneeX = (hipX + nearPedalX) * 0.5 + dir * 14 * s;
  const nearKneeY = (hipY + nearPedalY) * 0.5 - 9 * s;
  limb(ctx, hipX + dir * 2 * s, hipY + 2 * s, nearKneeX, nearKneeY, 10.5 * s, pants);
  limb(ctx, nearKneeX, nearKneeY, nearPedalX, nearPedalY, 8.6 * s, pants);
  ctx.fillStyle = maskOnly ? '#FFFFFF' : '#E8E3D8';
  ctx.beginPath();
  ctx.ellipse(nearPedalX + dir * 4 * s, nearPedalY + 1 * s, 7 * s, 3.5 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export function computeRunnerPose(hipX, footY, height, phase) {
  const s = height / 176;
  const bounce = -Math.abs(Math.sin(phase)) * 6.5 * s + 2.5 * s;
  const hipY = footY - 90 * s + bounce;
  const lean = 11 * s;
  const shoulderX = hipX + lean;
  const shoulderY = hipY - 52 * s;
  const headX = shoulderX + 5 * s;
  const headY = shoulderY - 21 * s;

  // Two-segment running legs with distinct flight, drive, heel-strike, knee-lift phases
  const solveLeg = (p) => {
    const thighAng = 0.95 * Math.sin(p) + 0.16;
    const kneeBend = 0.22 + 1.08 * Math.max(0, Math.cos(p - 0.35));
    const upperLen = 45 * s;
    const lowerLen = 45 * s;
    const kneeX = hipX + Math.sin(thighAng) * upperLen;
    const kneeY = hipY + Math.cos(thighAng) * upperLen;
    const shinAng = thighAng - kneeBend;
    let ankleX = kneeX + Math.sin(shinAng) * lowerLen;
    let ankleY = kneeY + Math.cos(shinAng) * lowerLen;
    if (ankleY > footY - 4 * s) {
      ankleY = footY - 4 * s;
    }
    return { kneeX, kneeY, ankleX, ankleY };
  };

  const solveArm = (p) => {
    const upperAng = 1.05 * Math.sin(p) - 0.10;
    const upperLen = 30 * s;
    const lowerLen = 28 * s;
    const elbowX = shoulderX + Math.sin(upperAng) * upperLen;
    const elbowY = shoulderY + Math.cos(upperAng) * upperLen;
    const forearmAng = upperAng + 1.32 + 0.26 * Math.sin(p);
    const handX = elbowX + Math.sin(forearmAng) * lowerLen;
    const handY = elbowY + Math.cos(forearmAng) * lowerLen;
    return { elbowX, elbowY, handX, handY };
  };

  const backLeg = solveLeg(phase + Math.PI);
  const frontLeg = solveLeg(phase);
  const backArm = solveArm(phase);
  const frontArm = solveArm(phase + Math.PI);

  return {
    s,
    hipX,
    hipY,
    shoulderX,
    shoulderY,
    headX,
    headY,
    backLeg,
    frontLeg,
    backArm,
    frontArm,
    footY,
  };
}

export function drawRunner(ctx, hipX, footY, height, phase, maskOnly = false) {
  const p = computeRunnerPose(hipX, footY, height, phase);
  const s = p.s;

  const skin = maskOnly ? '#FFFFFF' : '#D9A782';
  const skinShadow = maskOnly ? '#FFFFFF' : '#BD8A66';
  const singlet = maskOnly ? '#FFFFFF' : '#D9452E';
  const singletStripe = maskOnly ? '#FFFFFF' : '#F4ECE0';
  const shorts = maskOnly ? '#FFFFFF' : '#1E232B';
  const shoe = maskOnly ? '#FFFFFF' : '#F2ECE1';
  const shoeAccent = maskOnly ? '#FFFFFF' : '#D9452E';
  const hair = maskOnly ? '#FFFFFF' : '#241D1B';

  // Ground shadow anchored right under feet
  const shadowCx = (p.frontLeg.ankleX + p.backLeg.ankleX) * 0.5 + 10 * s;
  const shadowRx = Math.max(24 * s, Math.abs(p.frontLeg.ankleX - p.backLeg.ankleX) * 0.58 + 14 * s);
  drawGroundShadow(ctx, shadowCx, footY, shadowRx, 7.5 * s, maskOnly);

  ctx.save();

  // Back arm
  limb(ctx, p.shoulderX - 2 * s, p.shoulderY + 3 * s, p.backArm.elbowX, p.backArm.elbowY, 11 * s, skinShadow);
  limb(ctx, p.backArm.elbowX, p.backArm.elbowY, p.backArm.handX, p.backArm.handY, 9.5 * s, skinShadow);

  // Back leg
  limb(ctx, p.hipX - 2 * s, p.hipY, p.backLeg.kneeX, p.backLeg.kneeY, 15 * s, shorts);
  limb(ctx, p.backLeg.kneeX, p.backLeg.kneeY, p.backLeg.ankleX, p.backLeg.ankleY, 11.5 * s, skinShadow);
  ctx.fillStyle = shoe;
  ctx.beginPath();
  ctx.ellipse(p.backLeg.ankleX + 7 * s, p.backLeg.ankleY + 2 * s, 12.5 * s, 5.2 * s, -0.08, 0, Math.PI * 2);
  ctx.fill();

  // Torso (vermilion racing singlet)
  ctx.fillStyle = singlet;
  ctx.beginPath();
  ctx.moveTo(p.shoulderX - 13 * s, p.shoulderY - 3 * s);
  ctx.lineTo(p.shoulderX + 13 * s, p.shoulderY - 1 * s);
  ctx.lineTo(p.hipX + 12 * s, p.hipY + 2 * s);
  ctx.lineTo(p.hipX - 13 * s, p.hipY + 2 * s);
  ctx.closePath();
  ctx.fill();

  if (!maskOnly) {
    // Crisp white diagonal racing stripe on singlet
    ctx.strokeStyle = singletStripe;
    ctx.lineWidth = 4.5 * s;
    ctx.beginPath();
    ctx.moveTo(p.shoulderX - 8 * s, p.shoulderY + 18 * s);
    ctx.lineTo(p.shoulderX + 10 * s, p.shoulderY + 24 * s);
    ctx.stroke();
  }

  // Shorts
  ctx.fillStyle = shorts;
  ctx.beginPath();
  ctx.ellipse(p.hipX, p.hipY + 4 * s, 14 * s, 11 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  // Front leg
  limb(ctx, p.hipX + 2 * s, p.hipY + 1 * s, p.frontLeg.kneeX, p.frontLeg.kneeY, 16 * s, shorts);
  limb(ctx, p.frontLeg.kneeX, p.frontLeg.kneeY, p.frontLeg.ankleX, p.frontLeg.ankleY, 12 * s, skin);
  ctx.fillStyle = shoe;
  ctx.beginPath();
  ctx.ellipse(p.frontLeg.ankleX + 8 * s, p.frontLeg.ankleY + 2 * s, 13 * s, 5.5 * s, -0.05, 0, Math.PI * 2);
  ctx.fill();
  if (!maskOnly) {
    ctx.fillStyle = shoeAccent;
    ctx.beginPath();
    ctx.ellipse(p.frontLeg.ankleX + 1 * s, p.frontLeg.ankleY + 2 * s, 4.5 * s, 3.2 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Head & flowing hair
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.arc(p.headX, p.headY, 12.5 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.arc(p.headX - 2 * s, p.headY - 3 * s, 13 * s, Math.PI * 0.88, Math.PI * 2.15);
  ctx.fill();
  // Ponytail trailing behind
  ctx.beginPath();
  ctx.moveTo(p.headX - 11 * s, p.headY - 4 * s);
  ctx.quadraticCurveTo(p.headX - 24 * s, p.headY - 6 * s + Math.sin(phase * 2) * 3 * s, p.headX - 29 * s, p.headY + 5 * s);
  ctx.quadraticCurveTo(p.headX - 20 * s, p.headY + 4 * s, p.headX - 10 * s, p.headY + 2 * s);
  ctx.closePath();
  ctx.fill();

  // Front arm
  limb(ctx, p.shoulderX + 3 * s, p.shoulderY + 4 * s, p.frontArm.elbowX, p.frontArm.elbowY, 11.5 * s, skin);
  limb(ctx, p.frontArm.elbowX, p.frontArm.elbowY, p.frontArm.handX, p.frontArm.handY, 10 * s, skin);

  ctx.restore();

  // Compute exact tight bounding box (body + shadow) in working coordinates
  const xs = [
    p.headX - 30 * s,
    p.headX + 16 * s,
    p.frontLeg.ankleX + 22 * s,
    p.frontLeg.ankleX - 14 * s,
    p.backLeg.ankleX + 22 * s,
    p.backLeg.ankleX - 14 * s,
    p.frontArm.handX + 10 * s,
    p.frontArm.handX - 10 * s,
    p.backArm.handX + 10 * s,
    p.backArm.handX - 10 * s,
    shadowCx - shadowRx,
    shadowCx + shadowRx,
  ];
  const ys = [
    p.headY - 17 * s,
    footY + 9 * s,
  ];
  return {
    x: Math.floor(Math.min(...xs)),
    y: Math.floor(Math.min(...ys)),
    width: Math.ceil(Math.max(...xs) - Math.min(...xs)),
    height: Math.ceil(Math.max(...ys) - Math.min(...ys)),
  };
}
