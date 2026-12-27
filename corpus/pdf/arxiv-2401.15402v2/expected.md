# Universality for Three Bosons with Large, Negative Effective Range: Aspects and Addenda

## Abstract

Resummed-Range Effective Field Theory is the consistent non-relativistic Effective Field Theory of point interactions in systems with large two-body scattering length a and an effective range r_0 large in magnitude but negative. Its leading order is non-perturbative, and its observables depend only on the dimensionless ratio ξ := 2r_0/a once |r_0| is chosen as base unit. This presentation highlights aspects for three identical spinless bosons and adds details to a previous discussion [1]. At leading order, no three-body interaction is needed. A ground state exists only in the range 0.366 . . . ≥ ξ ≥ −8.72 . . ., and excited states display self-similarity and Discrete Scale Invariance, with small corrections for nonzero r_0.

## 1 Introduction

Two-body systems with shallow poles and effective ranges which are large in magnitude and negative occur most likely when k cot δ has a large and negative curvature, typically induced by a resonance just above zero momentum, like in narrow Feshbach resonances, the D_s^∗(2317) and some ΞN and ΞΞ systems [2–7]. Habashi and collaborators [8–10] studied such two-body systems by formulating a consistent non-relativistic Effective Field Theory (EFT) of one momentum-independent and one momentumdependent contact interaction between two identical spinless bosons. This presentation

1 discusses some aspects of the cornucopia of universal scaling properties in its *three*-boson sector, adding material to a comprehensive study [1], which also contains a fuller list of references.

## 2 A Digest of the Formalism

Consider a system of two identical spinless, non-relativistic bosons which are characterised by a scattering length a and effective range r_0. Once |r_0| is chosen as base unit for distances and momenta, its observables are universal in the sense that they depend only on the dimensionless ratio 2r_0

ξ := (1)

a

In the usual version called “Short-Range EFT”, one considers |r_0| ≪ |a| (ξ → 0) as perturbation and needs a stabilising three-boson (3B) interaction at leading order, leading to Efimov’s Discrete Scale Invariance [11–14]; see *e.g.* ref. [15] for a recent review. Here, we consider “Resummed-Range Effective Field Theory”, the extension of Short-Range EFT to include large, and hence non-perturbative, ξ. In the 2B sector, its leading order is of course still non-perturbative, and the two interactions are tuned to reproduce both a large scattering length a and an effective range r_0 \< 0 large in magnitude but negative [8–10]. The theory is also renormalisable provided the effective range is negative so that the Wigner bound is satisfied [16–19]:

r0 < 0 (2)

Its leading-order 2B S-matrix takes the “second-simplest” non-trivial form,

K + iκ^−\_2 K + iκ^+\_2

S = (3)

K − iκ2− K − iκ2+

characterised by exactly two poles with positions iκ^±\_2 in the complex momentum plane:

h p i r ≪a (ξ→0) 1 2

κ∓2 := − 1 ∓ 1 − ξ −−0−−−−−−→ , − (4)

[This equation includes the Short-Range EFT limit in un-rescaled variables, in which one pole becomes shallow, the other one deep.] Their evolution from one bound and one virtual state at ξ \< 0 to a resonance for ξ > 1 is shown in fig. 1.

In the 3B system, the leading order is of course still nonperturbative. The corresponding Faddeev equation is shown in fig. 2. The jth bound state at momentum iκ_3 is the nontrivial solution to its homogeneous part with S-wave kernel P + Q + P Q + (κ_3 )

K(−(κ3 ) ; P, Q) := P (j) q (5)

3Q^2 + 4(κ_3 )^2 \_{(j)} 4

2

2

−i

\+ virtual κ =−1± κ + κ−2

\+ virtual κ =−2 2 2

κ 2 2

**Fig. 1.** (Colour on-line) 2B poles in the complex momentum plane as ξ (κ^−\_2 ) increases (decreases).

−P −K

P K

**Fig. 2.** (Colour on-line) Diagram of the 3B Faddeev integral equation. Double line: 2B amplitude.

As a practical matter, one discretises the kernel and scans in the (rescaled) “binding energy” (κ_3 ) > 0 for solutions of

det[1 − K(−(κ3 ) ; P, Q)] = 0 (6)

on a mesh which weighs low momenta more than higher ones. For example,

P, Q = (ezP,Q − 1) κ−2 (ξ − ϵ) (7)

with ϵ ≈ ±10^{−[5...7]} renders robust results of high accuracy quickly on grids of between 500 and 2000 points over a wide range of “hard” cutoffs Λ ∈ [0.5; 3000]|r_0^{−1}|.

## 3 A Curated Selection of Results

Figure 3 shows the central result: the binding momenta iκ_3 for the ground and first three excited states of the 3B system display what looks by eye to be self-similarity and Discrete Scale Invariance similar to that found in the Efimov effect of Short-Range EFT. However, upon closer inspection, small difference surface. The ground state’s binding momentum at threshold is with κ\_{thr} ≈ 2.12 |r_0 | about 30% smaller than for an Efimov trajectory with the same 3B binding momentum at ξ = 0, where it is about 3.31 |r_0^{−1}|. The difference is still about 15% for the first excitation. At zero binding, the ground (first excited) state is about 30% (10%) further away than the Efimov case. Overall, trajectories of the ground state and first few excitations are shorter in κ^−\_2 than those of Efimov trajectories. And while the tower of states is infinitely high and deep in Short-Range EFT, no stably-bound state exists in Resummed-Range EFT outside the range 0.367 . . . ≥ ξ ≥ −8.726 . . . (namely −0.204 . . . ≤ κ^−\_2 ≤ 2.118 . . .), and excitations appear only for smaller |ξ| (|κ^−\_2 |): There are no bound states at ξ = −10, one at ξ = −1, two at ξ = −0.1, three at ξ = −0.01, and four at ξ = −0.0001.

These findings are however not un-surprising after a look at the kernel, eq. (5). The loop momentum Q dominates the 2B propagator for Q ≫ κ_3, ξ and tames its UV limit

3 so that a 3B interaction is not needed to stabilise the system against collapse. Since there are no external scales, no bound states emerge. At intermediate^{3Q2} + κ^2_3 ≫ 3Q^2 + 4κ^2_3 ≳ 4, the effective-range term^{3Q} + κ^2_3 dominates over the unitarity term

**Fig. 3.** (Colour on-line) Binding momenta κ_3 of the 3B system in |r_0^{−1}| as function of the 2B binding momentum κ^−\_2 (bottom scale, in |r_0^{−1}|) and of ξ (top scale), for the ground state (black) and the 1st (green), 2nd (red) and 3rd (blue) excitations. Logarithmic scales on both axes, with positive and negative values in κ^−\_2 (ξ) stitched together by a gray line. Gray region: 3B state unstable, κ_3 < κ^−\_2 .

p 4

3Q^2 + 4κ^2_3, and the integral still converges quickly. Since the binding momentum sets the scale of the loop momentum as Q ≲ κ_3, bound states can be supported for κ_3 ≲ 2. Indeed, the ground state’s binding momentum κ_3 ≤ 2.118 . . . agrees with this estimate. For such states, effective-range effects are large since |r_0| ∼ a (ξ ∼ 1).

Each bound state maps out a trajectory as function of ξ. At the Threshold Point

! −

κ\_{thr} := κ_3(ξ\_{thr}) = κ_2 (ξ\_{thr}), a 3B state emerges from the 2B continuum. As 0 > ξ > ξ\_{thr} decreases in magnitude, both this 3B and all 2B sub-systems are bound, until the binding momentum of the shallowest 2B bound state vanishes at Quasi-Unitarity κ^−\_2 (ξ = 0) = 0, namely infinite 2B scattering length. Nonetheless, the 3B state remains bound there, κ\_{3QU} := κ_3(ξ = 0) > 0. As ξ → 0 (and hence the effective range r_0 → 0)

2 p

becomes perturbative around this point,^{3Q}\_4 + κ^2_3 ≪ 3Q^2 + 4κ^2_3 and the leading contribution becomes identical to Efimov’s Short-Range EFT. This predicts that a

4 self-similar tower of Efimov states appears in which neighbouring trajectories obey “Efimov rescaling”, characterised by the transcendental number s_0 = 1.0062378 . . . :

(j) \!

However, there is no need for a 3B interaction since the binding momentum κ^+\_2 (ξ → 0) → −2 [|r_0|] of the second, virtual 2B state continues to provide a 2B scale for the 3B system’s binding momentum κ\_{3QU} := κ_3(ξ = 0) > 0. Since a natural scale persists there, the system is only called close to “*quasi*-unitarity”. It is from that r´egime that the overall graph inherits a semblance of self-similarity.

As ξ turns positive, one proceeds in the Borromean region of a state’s trajectory, where the 3B system continues to be bound albeit all 2B subsystems are unbound (*i.e.* κ^±\_2 \< 0 virtual). 3B binding continues to decrease until finally, the 3B system itself becomes unbound at Zero Binding κ_3(ξ\_{ZB}) = 0 for κ^−\_{2ZB} := κ^−\_2 (ξ\_{ZB}) \< 0.

Table 1 contains the binding momenta of the ground state and first three excitations at the three characteristic points. All these approach “Efimov scaling”, eq. (8), and the last row indeed infers universal constants of binding momenta for highly excited states. Numerical and extrapolation uncertainties are detailed in ref. [1].

**Table 1.** Characteristics of crucial points on the three-body trajectory: zero binding, quasi-unitarity and threshold. Values are given for the ground state and first three excitations as marked also in fig. 3, plus extrapolations for Efimov-like states. Uncertainties combine extrapolation and numerics.

|  |  |  |  |
| --- | --- | --- | --- |
|  | zero binding | quasi-unitarity | threshold |
|  | − −1 | − −1 | \! − −1 |
| state | κ_2 (κ_3 = 0) [\|r_0 \|] | κ_3(κ_2 = 0) [\|r_0 \|] | κ_3 = κ_2 [\|r_0 \|] |
| ground | −2.04318(6)·10^{−1} | 2.35412(3)·10^{−1} | 2.11862(2) |
| 1st exc. | −6.9517(5)·10^{−3} | 1.03030(5)·10^{−2} | 1.25108(1)·10^{−1} |
| 2nd exc. | −3.0144(1)·10^{−4} | 4.53987(1)·10^{−4} | 6.320(1)·10^{−3} |
| 3rd exc. | −1.3269(2)·10^{−5} | 2.00039(5)·10^{−5} | 2.810(3)·10^{−4} |
|  | −j ^π | −j ^π | −j ^π |
| j → ∞ | −0.1551(1) e ^s0 | 0.23381(8) e ^s0 | 3.31(2) e ^s0 |

Figure 4 shows the dependence of the binding momenta on the cutoff employed to solve eq. (6), confirming that the system is indeed renormalised (*i.e.* insensitive to sort-distance Physics) *without* a stabilising 3B interaction. Notice that the cutoff variation spans more than two “Efimov cycles”, Λ\_{max}/Λ\_{min} ≈ 6000 ≈ (e^{π/s0})^{2.8}.

Figure 5 shows that it is quite unlikely that more-deeply bound states exist, supporting the argument above. Its two graphs explore zeroes of the kernel’s determinant (6): the left one at quasi-unitarity κ^−\_2 = ξ = 0 (vertical gray line in fig. 3), the right one on a parallel to the threshold parametrised by κ^−\_2 = 0.9κ_3. Both explore more than two “Efimov cycles”, κ\_{3 max}/κ\_{3 min} ≈ 1000 ≈ (e^{π/s0})^{2.2}. Both determinants approach unity for large putative κ_3, with no indication of a turn-around. The trained eye will discern that what looks like a line is actually a dense set of points at which the determinant is sampled.

5

**Fig. 4.** (Colour on-line) Dependence of the binding momenta of the ground and first three exited states at quasi-unitarity on the cutoff of the integral equation eq. (6). For all states, the result at Λ ≈ 10|r_0| differs from the asymptotic one by ≲ 1%. At a relative accuracy of 10^{−5}, numerical instabilities enter for the second and third excitation.

While scaling is already approximately seen in fig. 3, it becomes more transparent when the trajectory of the jth bound state is normalised to its value at threshold,

\!

− (j)

R xκ := (j) := (j) (9)

and expressed as function of the rescaling variable x_κ with R (x_κ = 1) = 1. Inspired by Efimov’s universal function ∆(ξ) [12–14], one transforms in addition from Cartesian coordinates in the (x_κ, R^{(j)}(x_κ)) plane to polar ones,

√ π

x_κ = 2 ρ^{(j)}(θ) cos(θ + ) , 4 (10)

√ π

R^{(j)}(x_κ) = 2 ρ^{(j)}(θ) sin(θ + ) .

4

The threshold is then normalised to ρ(θ = 0) = 1, quasi-unitarity is at θ =^π_4 , and zero binding at θ =^3_4^π . Using an idea by Gattobigio *et al.* [20], the trajectories are in

**Fig. 5.** (Colour on-line) Determinant of the bound-state kernel, eq. (5), at putative values of κ_3 with fixed κ^−\_2 = 0 (left; quasi-unitarity) and κ_3 = κ^−\_2 /0.9 (right, parallel to threshold line). The dense κ_3

6 this form parametrised with residuals of ≪ 10^{−3} by the 7 constants of table 2 via

\!

X7

ρ(paramj) (θ) = exp c(nj) θn/2 (11)

**Table 2.** The highly correlated (|(c_n, c_m)| > 0.6) coefficients of ρ\_{param} of state j in eq. (11), in

|  |  |  |  |  |  |  |  |  |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| −n/2 |  |  |  |  |  |  | (j) | (j) |
| rad | . The 68% confidence interval for a prediction at a single, new θ is ρ\_{param}(θ) ± w\_{pred}. |  |  |  |  |  |  |  |
|  | (j) | (j) | (j) | (j) | (j) | (j) | (j) | (j) |
| state | c_1 | c_2 | c_3 | c_4 | c_5 | c_6 | c_7 | w\_{pred} |
| j = 0 | −4.7545 | 4.3710 | −7.4404 | 11.714 | −11.0015 | 5.54726 | −1.12595 | 0.00009 |
| j = 1 | −4.2764 | 1.0734 | −1.6005 | 5.4777 | −6.58104 | 3.64577 | −0.768214 | 0.00003 |
| j = 2 | −4.6823 | 1.4352 | −1.2221 | 4.1199 | −5.08001 | 2.87318 | −0.613720 | 0.00003 |
| j = 3 | −4.7003 | 1.1952 | 0.014514 | 1.5657 | −2.44535 | 1.53708 | −0.348975 | 0.00011 |

In this parametrisation shown in fig. 6, one clearly sees that a large effective range (*i.e.* large ξ) has indeed the biggest impact on the ground state, while its effect on higher excitations decreases. The second and third excitation’s trajectories are practically indistinguishable from each other, and either can be taken to represent an “Efimov” trajectory in Short-Range EFT with the same κ\_{3QU}.

**Fig. 6.** (Colour on-line) Top: Data and fit of trajectories of the ground state and first three exci-

− (j) √ (j)

7 This similarity also explains that within each trajectory, the ratios between κ_3 at zero binding and threshold, and between quasi-unitarity and threshold, approach the Efimov-scaling predictions of Short-Range EFT; see values on the axes of fig. 6.

However, there is an important difference. In Resummed-Range EFT, a 3B interaction is needed to stabilise the system. By dimensional transmutation, this renormalisation leads to a dimensionful scale parameter Λ\_∗ which fixes the position of the Efimov tower of 3B states, but whose value may differ in different systems since this theory has at leading order no knowledge of r_0. In contradistinction, the position of the tower is in Resummed-Range EFT a parameter-free prediction once the positions of the two 2B poles are determined. This different behaviour of the two EFTs is, of course, a consequence of the fact that Short-Range EFT has no remaining natural scale once the 2B binding is zero, while the second pole at κ^+\_2 = −2 still provides one in Resummed-Range EFT. Therefore, Resummed-Range EFT can be interpreted as an underlying theory to Short-Range EFT. It *predicts* Λ\_∗ in units of |r_0^{−1}| for r_0 \< 0 when one matches the 3B binding momentum of the same state in the two versions at quasi-unitarity. This value (in regularisation with a “hard” cutoff) is actually near-identical for all states, with a less-than 1% deviation even for the ground state:

Λ∗ = 0.610206(1) |r0 | (12)

## 4 Conclusion

In Resummed-Range EFT, properties of few-body systems are determined by two parameters: the two-body effective range r_0 and the dimensionless ratio ξ = 2r_0/a, where a is the 2B scattering length. As long as r_0 \< 0, this EFT is self-consistent and renormalisable at leading order without a three-body interaction. While its spectrum appears at first glance quite self-similar and close to a truncated Efimov spectrum, noticeable ξ-dependence exists for the ground state and lowest excitations. Still, the spectrum approaches Efimov’s exact Discrete Scale Invariance for higher excitations.

If Short-Range EFT is interpreted as low-energy version of Resummed-Range EFT, then the absolute position of the Efimov tower is fixed, and the corresponding Efimov scale is Λ\_∗ = 0.610206(1) |r_0^{−1}| (in a renormalisation scheme with “hard” cutoff regularisation); see eq. (12). It will be quite interesting to put this prediction to the test in systems where Resummed-Range EFT applies.

Further details about these findings and results on scattering a boson on a bound 2B state in Resummed-Range EFT can be found in ref. [1]. The fate of the 3B trajectory in the sub-threshold and unbound regions will be discussed in future publications [21]. Obvious extensions include systems of three identical fermions; bosons with different masses; more than three particles; and higher-order effects, *e.g.* from a 2B shape parameter. Finally, the predictions (with truncation estimates from higher-order effects) should be confronted with data of suitable systems in Atomic, Nuclear and Particle Physics which are characterised by a large but negative effective two-body effective range and a large-in-magnitude scattering length.

### Acknowledgements

It continues to be a pleasure to collaborate with Ubirajara van Kolck. I am grateful to the organisers and participants of EuroFewB 2023 in Mainz

8 for spirited, stimulating and profound discussions, a delightful atmosphere, and for indulging such a topic as the last plenary presentation. Instrumental for this research were the warm hospitality and financial support for stays at IJCLab Orsay and at the Kavli Institute for Theoretical Physics which is supported in part by the National Science Foundation under Grant No. NSF PHY-1748958. This material is based upon work supported in part by the U.S. Department of Energy, Office of Science, Office of Nuclear Physics, under award DE-SC0015393.

## Author Contributions

The single author contributed all of the effort to this presentation, and none more. hg.

## Data Availability Statement

All data underlying this work are available in full upon request from the author.

## Competing Interests

The author declares no competing interests.

## References

- [1] H. W. Griesshammer and U. van Kolck, Eur. Phys. J. A 59 (2023) 289 doi:10.1140/epja/s10050-023-01196-0 [arXiv:2308.01394 [nucl-th]].
- [2] J. van de Kraats, D. J. M. Ahmed-Braun, J. L. Li and S. J. J. M. F. Kokkelmans, Phys. Rev. A 107 (2023) 023301 doi:10.1103/PhysRevA.107.023301 [arXiv:2210.14200 [cond-mat.quant-gas]].
- [3] D. S. Petrov, Phys. Rev. Lett. 93 (2004) 143201 doi:10.1103/PhysRevLett.93.143201 [cond-mat/0404036 [cond-mat.stat-mech]].
- [4] I. Matuschek, V. Baru, F.-K. Guo and C. Hanhart, Eur. Phys. J. A 57 (2021) 101 doi:10.1140/epja/s10050-021-00413-y [arXiv:2007.05329 [hep-ph]].
- [5] A. M. Gasparyan, J. Haidenbauer and C. Hanhart, Phys. Rev. C 85 (2012) 015204 doi:10.1103/PhysRevC.85.015204 [arXiv:1111.0513 [nucl-th]].
- [6] J. Haidenbauer, U.-G. Meißner and S. Petschauer, Nucl. Phys. A 954 (2016) 273 doi:10.1016/j.nuclphysa.2016.01.006 [arXiv:1511.05859 [nucl-th]].
- [7] J. Haidenbauer and U.-G. Meißner, Phys. Lett. B 829 (2022) 137074 doi:10.1016/j.physletb.2022.137074 [arXiv:2109.11794 [nucl-th]].
- [8] J. B. Habashi, S. Sen, S. Fleming and U. van Kolck, Annals Phys. 422 (2020) 168283 doi:10.1016/j.aop.2020.168283 [arXiv:2007.07360 [nucl-th]]. 9
- [9] J. B. Habashi, S. Fleming and U. van Kolck, Eur. Phys. J. A 57 (2021) 169 doi:10.1140/epja/s10050-021-00452-5 [arXiv:2012.14995 [hep-ph]].
- [10] U. van Kolck, Symmetry 14 (2022) 1884 doi:10.3390/sym14091884 [arXiv:2209.08432 [hep-ph]].
- [11] V. Efimov, Phys. Lett. B 33 (1970) 563 doi:10.1016/0370-2693(70)90349-7.
- [12] V. N. Efimov, Sov. J. Nucl. Phys. 12 (1971) 589.
- [13] V. Efimov, Nucl. Phys. A 210 (1973) 157 doi:10.1016/0375-9474(73)90510-1.
- [14] V. Efimov, Sov. J. Nucl. Phys. 29 (1979) 546.
- [15] H.-W. Hammer, S. K¨onig and U. van Kolck, Rev. Mod. Phys. 92 (2020) 025004 doi:10.1103/RevModPhys.92.025004 [arXiv:1906.12122 [nucl-th]].
- [16] D. R. Phillips, S. R. Beane and T. D. Cohen, Annals Phys. 263 (1998) 255 doi:10.1006/aphy.1997.5771 [hep-th/9706070].
- [17] S. R. Beane, T. D. Cohen and D. R. Phillips, Nucl. Phys. A 632 (1998) 445 doi:10.1016/S0375-9474(98)00007-4 [nucl-th/9709062].
- [18] C. J. Fewster, J. Phys. A 28 (1995) 110 doi:10.1088/0305-4470/28/4/031 [hep-th/9412050].
- [19] D. R. Phillips and T. D. Cohen, Phys. Lett. B 390 (1997) 7 doi:10.1016/S0370-2693(96)01411-6 [nucl-th/9607048].
- [20] M. Gattobigio, M. G¨obel, H.-W. Hammer and A. Kievsky, Few B. Syst. 60 (2019) 40 doi:10.1007/s00601-019-1504-1 [arXiv:1903.05493 [cond-mat.quant-gas]].
- [21] H. W. Grießhammer and U. van Kolck, in preparation. 10
