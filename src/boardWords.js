// What a production card says once its opening date has passed. It used to
// say CLOSED for every show past opening, so a show in the middle of its run
// read as closed. The words follow the show's status, and a finished show
// uses the same word as the status menu (Struck).
export function pastOpeningLabel(status) {
  if (status === 'running') return 'RUNNING NOW';
  if (status === 'dark') return 'STRUCK';
  return 'OPENED';
}
