# Gazebo (gazebo-scene)

Requirements: VR-49 to VR-56 ([README](README.md#traceability)). Source:
`docs/design/gazebo-scene.md`, `services/gazebo-scene/README.md`, `compose.yml`
(service `gazebo-scene`, profile `gazebo`). Shortcuts:
[setup.md](setup.md#shortcuts-used-by-the-other-chapters).

Compose only: the scene is not deployed to minikube (the spec, Out of scope),
so every step of this chapter is `n/a on minikube`. The scene needs a display,
so it is not in CI either; CI runs only the filter node's unit tests (job
`gazebo-scene`).

## Install
What the host needs, on top of [setup.md](setup.md#compose):
- An X11 display: a Linux desktop (X11, or Wayland with XWayland). A host without a screen can use a virtual one,
  `Xvfb :99 -screen 0 1280x800x24 &` and `export DISPLAY=:99`; then the window
  is seen only through a screenshot (gazebo#3).
- The X socket folder `/tmp/.X11-unix` on the host: compose bind-mounts it
  read-only and fails at once when it is missing.
- `xhost` (package `x11-xserver-utils`): the container runs as uid 10001, and
  the X server must accept local clients of another user.
- The image, built once (it installs Gazebo Harmonic; the first build takes
  several minutes):
  ```sh
  docker compose --profile gazebo build gazebo-scene
  ```
  Expected: exit 0, and `docker image ls agent-team-demo-e2e-gazebo-scene`
  lists the image.

## Configuration
| Setting | Where | Value for this chapter |
|---|---|---|
| `DISPLAY` | the shell that runs `docker compose` | the host display, for example `:0` (Xvfb: `:99`) |
| `GAZEBO_SCENE_KEEP_EVERY_N` | `.env` or the shell | unset: 10 (integer >= 1) |
| `ROS_DOMAIN_ID` | `.env` (read by gazebo-scene, and by ros2-publisher at config version 0) | `0` |
| `ROS_STATIC_PEERS` | `.env` | empty (the same value as ros2-publisher's) |
| ros2-publisher's `domain_id` | its config ([ros2#2](ros2.md#ros22-with-a-ros2-domain-the-trajectory-is-on-trajectory)) | `0`, the same domain |

ros2-publisher takes its domain from its config once a config has been set
(ros2#2 sets one and then restores `null`), so set the domain through the
config every time, as below; the `.env` value is then needed only by
gazebo-scene. Without a domain (`ROS_DOMAIN_ID` empty, or the
config's `domain_id` null), ros2-publisher publishes nothing and no path
ever appears. Changing ros2-publisher's domain drops the trajectory it kept:
send a new launch after it.

The image sets `GZ_PARTITION=gazebo_scene`, so that the marker node finds
Gazebo's `/marker` service; do not override it.

## gazebo#1 The profile is off by default
```sh
docker compose config --services | grep -c '^gazebo-scene$'
docker compose --profile gazebo config --services | grep -c '^gazebo-scene$'
docker compose up -d && docker compose ps -a --format '{{.Service}}' | grep -c '^gazebo-scene$'
```
Expected: `0`, `1`, `0` (the system is up and gazebo-scene has no container).

## gazebo#2 Start the scene
Set the ROS2 domain of ros2-publisher, let the X server accept the container,
then start the profile:
```sh
curl -s -X PUT "$CTL/api/config/ros2-publisher" -H 'content-type: application/json' \
  -d '{"values":{"domain_id":0,"static_peers":[],"trajectory_topic":"/trajectory"}}' -o /dev/null -w '%{http_code}\n'
xhost +local:
ROS_DOMAIN_ID=0 docker compose --profile gazebo up -d
sleep 30
docker compose ps gazebo-scene --format '{{.State}}'
docker compose logs gazebo-scene | grep -E 'waiting for trajectories'
curl -s "$CTL/api/services" | jq -r '.services[] | select(.name=="ros2-publisher") | "\(.state) \(.detail)"'
```
Expected: `200`; `running`; one line
`waiting for trajectories on /trajectory (keep_every_n 10, path on /gazebo_scene/path)`;
`ok publishing on /trajectory, 1 subscribers` (the filter node is the subscriber).
The other services are still `running` (`docker compose ps`).

## gazebo#3 The empty world
Before any launch since the scene started (or with no trajectory yet on the
domain), look at the Gazebo window (Xvfb: `import -window root /tmp/gazebo-empty.png`,
ImageMagick, then open the file).

Expected: Gazebo's window ("Gazebo Sim"), world `gazebo_scene` (the
`Name` of the World panel), a grey ground plane with its grid, and no line.
The Entity Tree lists `ground_plane`, `enu_axes` and the light `sun`, and no
other model. The axes are 1 m long at the origin (x red, y green, z blue):
zoom in on the centre of the grid with the mouse wheel to see them.

The node gets the latest trajectory on start-up (transient local, kept by
ros2-publisher while it runs). If one was already published on domain 0, its
path is drawn at once: for an empty world, restart ros2-publisher first,
then gazebo-scene (`docker compose --profile gazebo restart ros2-publisher`,
then `docker compose --profile gazebo restart gazebo-scene`).

## gazebo#4 A launch shows its path
Subscribe to the path from a sibling container of the gazebo-scene image (it
has the ROS2 CLI and `nav_msgs`), then send the reference launch (after the
window, VR-3):
```sh
docker run --rm --network agent-team-demo-e2e_default -e ROS_DOMAIN_ID=0 -e ROS_HOME=/tmp/ros \
  --entrypoint bash agent-team-demo-e2e-gazebo-scene:latest -c \
  'source /opt/ros/jazzy/setup.bash && timeout 400 ros2 topic echo --once --full-length --qos-reliability reliable --qos-durability transient_local /gazebo_scene/path nav_msgs/msg/Path' > /tmp/path.yaml &
sleep 10
curl -s -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"; echo
wait
docker compose logs gazebo-scene | grep -E "trajectory '.*': [0-9]+ of [0-9]+ samples|shown in Gazebo"
```
Expected:
- the 202 body has a `launch_id`; the log line names that id, with K kept of
  S samples, followed by `path of K points shown in Gazebo` (the marker
  node), and K is the kept count for N = 10:
  `S=<S>; echo $(( (S - 1) / 10 + 1 + ((S - 1) % 10 != 0) ))` prints K;
- `/tmp/path.yaml` has `frame_id: world` and K poses
  (`grep -c 'position:' /tmp/path.yaml` prints K, the header has none); the
  first pose is at x 0, y 0, z 0 (the launch position of `$REF`), the last
  has z close to 0 (back on the ground), and every orientation is
  `w: 1.0` (`grep -c 'w: 1.0' /tmp/path.yaml` prints K);
  With `$REF`: S = 1661 and K = 167, the last pose at about x 551.47,
  y 551.47, z 0 and stamp 16.598 s;
- in the window: one line from the origin, up and back to the ground, at the
  end of the path. Zoom out with the mouse wheel to see it whole (the
  reference launch lands about 780 m away).

## gazebo#5 The next launch replaces the path
Wait for the window, then send a launch in another direction:
```sh
sleep 300
curl -s -X POST "$API/launches" -H 'content-type: application/json' \
  -d '{"mass_kg":10,"position":{"x_m":0,"y_m":0,"z_m":0},"azimuth_deg":135,"elevation_deg":60,"force_n":500,"burn_duration_s":2}'; echo
sleep 10
docker compose logs gazebo-scene | grep -E "trajectory '.*': [0-9]+ of [0-9]+ samples" | tail -1
```
Expected: the log line names the new `launch_id` (again 167 of 1661 samples:
only the direction changed); in the window only one line is shown, in another
direction (azimuth 135°: x negative, y positive), and the line of gazebo#4 is
gone. Keep the same camera as in gazebo#4 to compare.

## gazebo#6 keep_every_n = 1 keeps every sample
```sh
GAZEBO_SCENE_KEEP_EVERY_N=1 ROS_DOMAIN_ID=0 docker compose --profile gazebo up -d gazebo-scene
sleep 30
docker compose logs gazebo-scene | grep -E 'keep_every_n 1,|samples on' | tail -2
```
Expected: `waiting for trajectories on /trajectory (keep_every_n 1, ...)` and,
for the trajectory of gazebo#5 (kept by ros2-publisher, transient local),
`trajectory '<id of gazebo#5>': S of S samples on /gazebo_scene/path` (K = S).

## gazebo#7 A bad keep_every_n stops the scene
```sh
for n in 0 ten; do
  GAZEBO_SCENE_KEEP_EVERY_N=$n ROS_DOMAIN_ID=0 docker compose --profile gazebo up -d gazebo-scene
  sleep 60
  docker compose ps -a gazebo-scene --format '{{.State}} {{.ExitCode}}'
  docker compose logs gazebo-scene | grep -m1 'not starting'
done
```
Expected, for `0`: `exited 1` and
`not starting: keep_every_n must be an integer >= 1, got 0`; for `ten`:
`exited 1` and `not starting: keep_every_n must be an integer >= 1, got a string (ten)`.
The container is retried at most 3 times
(`restart: on-failure:3`) and then stays `exited`; the other services stay
`running`.

## gazebo#8 Without a display the scene does not start
```sh
DISPLAY= ROS_DOMAIN_ID=0 docker compose --profile gazebo up -d gazebo-scene
sleep 30
docker compose ps -a gazebo-scene --format '{{.State}} {{.ExitCode}}'
docker compose logs gazebo-scene | grep -m1 'DISPLAY is not set'
```
Expected: `exited 1`, and a line containing
`DISPLAY is not set: Gazebo's window needs the host display`.

## Stop
```sh
docker compose --profile gazebo stop gazebo-scene && docker compose --profile gazebo rm -f gazebo-scene
xhost -local:
curl -s -X PUT "$CTL/api/config/ros2-publisher" -H 'content-type: application/json' \
  -d '{"values":{"domain_id":null,"static_peers":[],"trajectory_topic":"/trajectory"}}' >/dev/null
```
