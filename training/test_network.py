import torch

from mauze_env import OBS_DIM
from network import SYMMETRIES, SymmetricPolicy, observation_map, turn_direction


def test_turning_the_maze_turns_the_choice():
    torch.manual_seed(0)
    network = SymmetricPolicy((6, 3))
    obs = torch.randn(5, OBS_DIM)
    logits = network(obs)
    assert logits.std() > 0
    for symmetry in SYMMETRIES:
        index, sign = observation_map(symmetry)
        turned = network(obs[:, torch.from_numpy(index)] * torch.from_numpy(sign))
        moved = [turn_direction(symmetry, d) for d in range(4)]
        torch.testing.assert_close(turned[:, moved], logits, atol=1e-5, rtol=1e-4)
