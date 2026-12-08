// The authored rule-sets (spec §12). Each is validated at import.
import { validateRuleSet } from '../ruleset';
import type { RuleSet } from '../types';
import oneInk from './one-ink.json';
import inkAndKin from './ink-and-kin.json';
import bimodalMosaic from './bimodal-mosaic.json';
import invertedMosaic from './inverted-mosaic.json';
import highFireFive from './high-fire-five.json';
import earthField from './earth-field.json';
import twoClay from './two-clay.json';
import colouredField from './coloured-field.json';

export const RULESETS: RuleSet[] = [oneInk, inkAndKin, bimodalMosaic, invertedMosaic, highFireFive, earthField, twoClay, colouredField].map(validateRuleSet);
export const RULESET_BY_ID: Record<string, RuleSet> = Object.fromEntries(RULESETS.map(r => [r.id, r]));
