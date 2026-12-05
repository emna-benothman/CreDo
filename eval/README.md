# Jeu d'évaluation CreDo Voice (`eval/`)

Ce dossier contient les phrases d'évaluation et le script d'exécution (`run_eval.ts`) :
- `dataset.json` : **1 000 phrases** (600 commandes structurées + 400 formulations en style « parole libre » inspirées de B2) avec intention attendue, paramètres attendus et indicateur `expectClarification`.
- `run_eval.ts` : exécuteur compatible mode `--mock` (faux LLM scripté) et mode réel Claude (`ANTHROPIC_API_KEY`), mesurant précision d'intention, paramètres, taux de redemande, faux positifs et violations de sécurité.

## Avertissement d'honnêteté sur les métriques
- Le score `1` (`100 %`) obtenu avec `--mock` **mesure uniquement la mécanique du harnais et les garde-fous déterministes des outils** (schémas, blocage de transfert sans montant, désambiguïsation, absence d'écriture ledger), et **en aucun cas** la compréhension réelle du derja tunisien ni du français.
- **Aucune précision réelle du LLM n'a été mesurée tant que `ANTHROPIC_API_KEY` n'est pas fournie** et que `npx tsx ../eval/run_eval.ts` n'a pas été exécuté contre le vrai modèle.

## Commandes
```bash
# Test de la mécanique uniquement (faux LLM scripté)
cd api && npx tsx ../eval/run_eval.ts --mock

# Évaluation réelle avec Claude (requiert ANTHROPIC_API_KEY dans l'environnement)
cd api && npx tsx ../eval/run_eval.ts
```
