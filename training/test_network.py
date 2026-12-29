import pytest
import torch

from mauze_env import obs_dim
from network import SYMMETRIES, SymmetricPolicy, observation_map, turn_direction


@pytest.mark.parametrize("window", [7, 9, 11, 15])
def test_turning_the_maze_turns_the_choice(window):
    torch.manual_seed(0)
    network = SymmetricPolicy((6, 3), window)
    obs = torch.randn(5, obs_dim(window))
    logits = network(obs)
    assert logits.std() > 0
    for symmetry in SYMMETRIES:
        index, sign = observation_map(symmetry, window)
        turned = network(obs[:, torch.from_numpy(index)] * torch.from_numpy(sign))
        moved = [turn_direction(symmetry, d) for d in range(4)]
        torch.testing.assert_close(turned[:, moved], logits, atol=1e-5, rtol=1e-4)
