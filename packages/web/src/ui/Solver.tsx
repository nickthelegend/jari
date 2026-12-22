/** A solver's name and who runs it, from the registry on chain (not from a list of ours). */
import { Role, agentsByRole, useChain } from "../data/chain";
import { isTeam, nameOf } from "../data/recorded";
import { TeamRun } from "./primitives";

export function useSolvers() {
  const q = useChain(`agents:${Role.Solver}`, () => agentsByRole(Role.Solver));
  return (who: string) => {
    const a = q.data?.find((x) => x.info.who === who)?.info;
    return { name: a?.name ?? nameOf(who) ?? `Solver ${who.slice(-4)}`, team: a?.runByTeam ?? isTeam(who) };
  };
}
export function SolverName({ who, of }: { who: string; of: ReturnType<typeof useSolvers> }) {
  const s = of(who);
  return (
    <>
      {s.name} {s.team ? <TeamRun /> : <span className="chip chip-pass">outside</span>}
    </>
  );
}
