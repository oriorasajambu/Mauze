"""Improve a finished imitation model with PPO.

    python training/ppo.py --start public/models/mauze-ai-axion.safetensors --out training/runs/b.safetensors

Imitation copies a teacher that never leaves a wrong branch early and prices every branch as if it had to be
walked in full. PPO learns from complete runs instead, so it can find out which of those habits pay. See
`ppo_rollout.py` for how runs are cut into pieces and rewarded.

The critic is a separate network that guesses how a run will end, from what the mouse sees and a few things it
does not. It only exists during training. A penalty holds the policy near the starting model. It relaxes slowly
at forks but not in corridors, where the mouse has nothing to gain and one habit of turning back makes a loop.
"""

from __future__ import annotations

import argparse
import copy
import time
from pathlib import Path

import numpy as np
import torch
from torch import nn

from mauze_env import SIZES, obs_dim
from ppo_rollout import PRIVILEGED_DIM, Mazes, advantages
from train import (
    Stopwatch,
    build_mazes,
    load_model,
    save_checkpoint,
    save_model,
    to_arrays,
    to_observations,
    validate,
)

MAZES = {"small": 128, "medium": 128, "big": 128, "massive": 128}  # played side by side
DECISIONS = 64  # per maze and round
VALIDATION_MAZES = {"small": 2000, "medium": 2000, "big": 1000, "massive": 1000}
CRITIC_ROUNDS = 15  # the critic learns alone first
EPOCHS = 3
BATCH = 4096
CLIP = 0.1
LEARNING_RATE = 1e-4
CRITIC_LEARNING_RATE = 5e-4
TRACE = 0.95  # lambda of the advantage estimates
KL_STOP = 0.01  # ends a round's updates once the policy has moved this far from the one that played
KL_PENALTY = (0.1, 0.02)  # first to last round, towards the starting model, at forks
HALL_PENALTY = 1.0  # the same in corridors, in every round
SOLVED_MARGIN = 0.002  # a solve rate this far below the starting model's counts as a bad check
BAD_CHECKS = 3


class Critic(nn.Module):
    def __init__(self, window: int):
        super().__init__()
        self.layers = nn.Sequential(
            nn.Linear(obs_dim(window) + PRIVILEGED_DIM, 256), nn.ReLU(), nn.Linear(256, 128), nn.ReLU(),
            nn.Linear(128, 1),
        )

    def forward(self, obs, privileged):
        return self.layers(torch.cat((obs, privileged), dim=1)).squeeze(1)


def log_policy(network, obs, open_moves):
    """Log-probabilities of the four moves, with walls ruled out."""
    return torch.log_softmax(network(obs).masked_fill(~open_moves, -1e9), dim=1)


def divergence(log_p, log_q):
    """KL divergence from q to p for each state. Ruled-out moves have probability 0 in both."""
    return (log_p.exp() * (log_p - log_q)).sum(dim=1)


def hall_divergence(start, network, header, window, open_moves):
    seen = open_moves.any(dim=1)
    obs, open_moves = to_observations(header[seen], window[seen]), open_moves[seen]
    with torch.no_grad():
        log_start = log_policy(start, obs, open_moves)
    return divergence(log_start, log_policy(network, obs, open_moves)).mean()


def in_batches(function, *columns):
    with torch.no_grad():
        return torch.cat([function(*batch) for batch in zip(*(column.split(BATCH) for column in columns))])


def play_round(network, critic, mazes, seed):
    """Play one piece of every maze. Returns the training columns and how the runs that finished ended."""
    arrays = to_arrays(network)
    parts, endings = [], {}
    for size, group in mazes.items():
        *halls, header, window, privileged, open_bits, action, logp, reward, ended, endings[size] = group.play(
            arrays, DECISIONS, seed + group.width
        )
        hall_header, hall_window, hall_bits = halls
        count = len(header)
        flat = [torch.from_numpy(a.reshape(-1, a.shape[-1])) for a in (header, window, privileged)]
        values = in_batches(lambda h, w, p: critic(to_observations(h, w), p), *flat)
        values = values.numpy().reshape(count, DECISIONS + 1)
        advantage = advantages(reward, values, ended, TRACE)
        target = advantage + values[:, :-1]
        # Each size on its own scale: a detour matters far less to one move in a Massive maze than in a Small one.
        advantage = (advantage - advantage.mean()) / (advantage.std() + 1e-8)
        open_moves, hall_moves = ((bits[..., None] >> np.arange(4)) & 1 == 1 for bits in (open_bits, hall_bits))
        columns = (
            header, window, privileged, open_moves, action, logp, advantage, target,
            hall_header, hall_window, hall_moves,
        )
        parts.append([torch.from_numpy(a[:, :DECISIONS].reshape(-1, *a.shape[2:])) for a in columns])
    return [torch.cat(column) for column in zip(*parts)], endings


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--start", type=Path, required=True, help="the finished imitation model")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--rounds", type=int, default=300)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--check-every", type=int, default=20)
    parser.add_argument("--learning-rate", type=float, default=LEARNING_RATE)
    parser.add_argument("--kl-penalty", type=float, nargs=2, default=KL_PENALTY)
    parser.add_argument("--resume", action="store_true", help="carry on from the checkpoint next to --out")
    args = parser.parse_args()
    checkpoint_path = args.out.with_suffix(".checkpoint.pt")
    recipe = {
        "start": args.start.name, "rounds": args.rounds, "seed": args.seed,
        "learning_rate": args.learning_rate, "kl_penalty": tuple(args.kl_penalty),
    }

    torch.manual_seed(args.seed)
    start = load_model(args.start)
    network = copy.deepcopy(start)
    critic = Critic(start.window)
    optimizer = torch.optim.Adam(network.parameters(), args.learning_rate, eps=1e-5)
    critic_optimizer = torch.optim.Adam(critic.parameters(), CRITIC_LEARNING_RATE)
    mazes = {size: Mazes(SIZES[size], count, f"train-ppo-{args.seed}") for size, count in MAZES.items()}
    validation = {size: build_mazes("validation", size, n) for size, n in VALIDATION_MAZES.items()}
    clock = Stopwatch()
    modules = (network, critic, optimizer, critic_optimizer)

    def check(label):
        with clock.time("validation"):
            scores = validate(network, validation)
        summary = "  ".join(f"{s} {100 * a:.2f}%/{r:.4f}" for s, (a, r) in scores.items())
        mean_ratio = float(np.mean([ratio for _, ratio in scores.values()]))
        print(f"{label}  mean ratio {mean_ratio:.4f}  solved/ratio: {summary}", flush=True)
        return {size: float(solved) for size, (solved, _) in scores.items()}, mean_ratio

    if args.resume:
        saved = torch.load(checkpoint_path)
        if saved["recipe"] != recipe:
            raise SystemExit(f"{checkpoint_path} belongs to another run: {saved['recipe']}, not {recipe}.")
        for part, state in zip(modules, saved["states"]):
            part.load_state_dict(state)
        for size, arrays in saved["mazes"].items():
            mazes[size].arrays = {name: array.numpy() for name, array in arrays.items()}
        torch.set_rng_state(saved["rng"])
        progress = saved["progress"]
    else:
        solved, best = check("start")
        save_model(network, args.out, half=False)
        progress = {"round": 0, "seconds": 0.0, "steps": 0, "solved": solved, "best": best, "bad": 0}

    began = time.time() - progress["seconds"]
    totals, endings_since = [], {size: np.zeros(3, dtype=np.int64) for size in SIZES}
    for round_index in range(progress["round"] + 1, args.rounds + 1):
        with clock.time("walks"):
            columns, endings = play_round(network, critic, mazes, args.seed * 1_000_003 + round_index * 10_007)
        for size, counts in endings.items():
            endings_since[size] += counts
        header, window, privileged, open_moves, action, old_logp, advantage, target, *halls = columns
        relax = max(0, round_index - CRITIC_ROUNDS - 1) / max(1, args.rounds - CRITIC_ROUNDS - 1)
        penalty = args.kl_penalty[0] * (args.kl_penalty[1] / args.kl_penalty[0]) ** relax
        learning_policy = round_index > CRITIC_ROUNDS
        with clock.time("learning"):
            for _ in range(EPOCHS):
                for batch in torch.randperm(len(header)).split(BATCH):
                    obs = to_observations(header[batch], window[batch])
                    critic_loss = nn.functional.mse_loss(critic(obs, privileged[batch]), target[batch])
                    critic_optimizer.zero_grad()
                    critic_loss.backward()
                    nn.utils.clip_grad_norm_(critic.parameters(), 1.0)
                    critic_optimizer.step()
                    if not learning_policy:
                        continue
                    log_p = log_policy(network, obs, open_moves[batch])
                    change = log_p.gather(1, action[batch, None]).squeeze(1) - old_logp[batch]
                    ratio = change.exp()
                    moved = (ratio - 1 - change).mean().item()  # KL from the policy that played
                    if moved > KL_STOP:
                        learning_policy = False
                        continue
                    gain = torch.min(ratio * advantage[batch], ratio.clamp(1 - CLIP, 1 + CLIP) * advantage[batch])
                    with torch.no_grad():
                        log_start = log_policy(start, obs, open_moves[batch])
                    drift = divergence(log_start, log_p).mean()
                    hall_drift = hall_divergence(start, network, *(column[batch] for column in halls))
                    optimizer.zero_grad()
                    (penalty * drift + HALL_PENALTY * hall_drift - gain.mean()).backward()
                    nn.utils.clip_grad_norm_(network.parameters(), 0.5)
                    optimizer.step()
                    progress["steps"] += 1
                    totals.append((moved, drift.item(), hall_drift.item(), critic_loss.item() / target.var().item()))

        if round_index % args.check_every == 0 or round_index == args.rounds:
            solved, mean_ratio = check(f"round {round_index}  {time.time() - began:.0f}s")
            moved, drift, hall_drift, unexplained = np.mean(totals, axis=0) if totals else (0, 0, 0, 1)
            runs = "  ".join(f"{size} {'/'.join(map(str, counts))}" for size, counts in endings_since.items())
            print(
                f"  steps {progress['steps']}  KL {moved:.4f}  from start {drift:.4f}, in corridors {hall_drift:.5f}  "
                f"critic explains {100 * (1 - unexplained):.0f}%  solved/looped/capped in training: {runs}\n"
                f"  time since the last line: {clock.report()}",
                flush=True,
            )
            totals, endings_since = [], {size: np.zeros(3, dtype=np.int64) for size in SIZES}
            reliable = all(solved[size] >= progress["solved"][size] - SOLVED_MARGIN for size in SIZES)
            progress["bad"] = 0 if reliable else progress["bad"] + 1
            if reliable and mean_ratio > progress["best"]:
                progress["best"] = mean_ratio
                save_model(network, args.out, half=False)
            progress["round"], progress["seconds"] = round_index, time.time() - began
            save_checkpoint(
                checkpoint_path,
                {
                    "recipe": recipe,
                    "progress": progress,
                    "states": [part.state_dict() for part in modules],
                    "rng": torch.get_rng_state(),
                    "mazes": {
                        size: {name: torch.from_numpy(array) for name, array in group.arrays.items()}
                        for size, group in mazes.items()
                    },
                },
            )
            if progress["bad"] >= BAD_CHECKS:
                print(f"Stopped: a solve rate stayed too low for {BAD_CHECKS} checks.")
                break


if __name__ == "__main__":
    main()
