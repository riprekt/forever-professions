import { PROFESSIONS } from './catalogs.mjs';

export const PROFESSION_NAMES = [...PROFESSIONS.values(), 'Mining', 'First Aid'];

// The client lists a few Alchemy recipes above the usual leveling cap.
export function maxSkill(name) {
  return name === 'Alchemy' ? 315 : 300;
}

// A missing profession is unavailable. A selected profession with a blank skill
// has no limit. The original, unrestricted ledger needs no saved profile.
export function normalizeProfile(profile) {
  if (!profile?.skills || typeof profile.allowCooldowns !== 'boolean') return null;
  const skills = {};
  for (const name of PROFESSION_NAMES) {
    if (!Object.hasOwn(profile.skills, name)) continue;
    const skill = profile.skills[name];
    if (skill !== null && (!Number.isInteger(skill) || skill < 1 || skill > maxSkill(name))) return null;
    skills[name] = skill;
  }
  if (!Object.keys(skills).length) return null;
  if (profile.allowCooldowns && PROFESSION_NAMES.every(name => skills[name] === null)) return null;
  return { skills, allowCooldowns: profile.allowCooldowns };
}

export function profileRestriction(recipe, profile) {
  if (!profile) return null;
  const skill = profile.skills[recipe.profession];
  if (skill === undefined) return 'profession';
  if (skill !== null && recipe.skill === null) return 'unknown-skill';
  if (skill !== null && recipe.skill > skill) return 'skill';
  if (!profile.allowCooldowns && recipe.cooldownSeconds > 0) return 'cooldown';
  return null;
}

export function canUseRecipe(recipe, profile) {
  return profileRestriction(recipe, profile) === null;
}
