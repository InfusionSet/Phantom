# Phantom

<img src="./assets/phantom.svg" width="72" align="right" alt="">

A simulated type-1 diabetic patient, for bench-testing open-source automated insulin delivery
(AndroidAPS first, later Loop and Trio) without a person on the other end. It runs as one Docker
container with a web page. It sends its simulated CGM readings to a Nightscout site, reads back what
the loop did, and lets you feed it, stress it, make it ill, break its infusion site or its sensor,
and watch how the loop copes.

> **Bench testing only.** Phantom is not a medical device. Never use it, or anything it shows, to
> make treatment decisions for a person, and never point a loop that doses a real person at a
> Nightscout site that Phantom writes to.

## Start here

- **[The user guide](guide/README.md)**: installing Phantom, the first start, every part of its
  page with phone screenshots, pairing with AndroidAPS, the safety gates, and troubleshooting.

## Reference

| Doc | What it is |
| --- | --- |
| [The REST API](api.md) | Everything the page does, for scripts |
| [The patient model](model.md) | The equations, the parameters and their sources, the body's own variability, the sensor, and what an implementation is checked against |
| [AndroidAPS client control](aaps-client-control.md) | AndroidAPS's client-control protocol, as Phantom implements it, and what is not yet confirmed |
| [The design](design.md) | The design Phantom was built from: the Nightscout link, the two ways into AndroidAPS, the engine, storage, tests |
| [Research notes](research/README.md) | The reading notes behind the model and the protocol |

The source, the container image and the issue tracker are on
[GitHub](https://github.com/InfusionSet/Phantom). MIT licence.
